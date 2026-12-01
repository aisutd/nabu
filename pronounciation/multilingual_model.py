"""Shared multilingual mouth encoder, contrastive objectives, augmentation and checkpoint I/O.

The encoder IS the existing Nabu BiGRU (`mouth_training.MouthEncoder`): same layers,
same parameter names, so every English checkpoint loads strictly. Optional language
conditioning adds small zero-initialised modules, so at initialisation a conditioned
model computes exactly what the English model computes.
"""
from __future__ import annotations

import hashlib
import math
import os
from pathlib import Path

import torch
import torch.nn.functional as F
from torch import nn

from .training.mouth_training import SHAPE, MouthEncoder

CONDITIONING = ("none", "film", "adapter")
OBJECTIVES = ("instance", "supcon", "hybrid")
AUGMENTATIONS = ("legacy", "strong")
LEGACY_MODES = {"multivsr-finetune", "train-validation", "full-data"}
MULTILINGUAL_MODE = "multivsr-multilingual"


class MultilingualMouthEncoder(MouthEncoder):
    """BiGRU mouth encoder + optional language conditioning on the pooled sequence features.

    conditioning='none'    identical to MouthEncoder (state dicts interchangeable)
    conditioning='film'    pooled * (1 + gamma_lang) + beta_lang        (zero-init -> identity)
    conditioning='adapter' pooled + Up_lang(ReLU(Down_lang(pooled)))     (Up zero-init -> identity)
    """

    def __init__(self, hidden=64, embedding_dim=64, languages=("en",), conditioning="none", lang_dim=16, adapter_rank=16):
        super().__init__(hidden=hidden, embedding_dim=embedding_dim)
        if conditioning not in CONDITIONING:
            raise ValueError(f"conditioning must be one of {CONDITIONING}")
        self.hidden, self.embedding_dim = int(hidden), int(embedding_dim)
        self.languages = list(languages)
        self.conditioning = conditioning
        self.lang_dim, self.adapter_rank = int(lang_dim), int(adapter_rank)
        width = 2 * self.hidden
        if conditioning == "film":
            self.lang_embed = nn.Embedding(len(self.languages), self.lang_dim)
            self.film = nn.Linear(self.lang_dim, 2 * width)
            nn.init.zeros_(self.film.weight)
            nn.init.zeros_(self.film.bias)
        elif conditioning == "adapter":
            self.adapter_down = nn.Parameter(torch.randn(len(self.languages), width, self.adapter_rank) / math.sqrt(width))
            self.adapter_up = nn.Parameter(torch.zeros(len(self.languages), self.adapter_rank, width))

    def language_ids(self, codes, device=None) -> torch.Tensor:
        lookup = {c: i for i, c in enumerate(self.languages)}
        missing = sorted({c for c in codes if c not in lookup})
        if missing:
            raise ValueError(f"Model was not built for languages {missing}; it knows {self.languages}")
        return torch.tensor([lookup[c] for c in codes], dtype=torch.long, device=device)

    def forward(self, x, lang_ids=None):
        if x.ndim != 4 or tuple(x.shape[1:]) != SHAPE:
            raise ValueError(f"Expected (batch, 29, 40, 3), got {tuple(x.shape)}")
        features, _ = self.net(x.reshape(x.shape[0], 29, 120))
        pooled = features.mean(dim=1)
        if self.conditioning != "none":
            if lang_ids is None:
                raise ValueError(f"A language-conditioned ({self.conditioning}) model needs language ids")
            lang_ids = lang_ids.to(pooled.device)
            if self.conditioning == "film":
                gamma, beta = self.film(self.lang_embed(lang_ids)).chunk(2, dim=-1)
                pooled = pooled * (1 + gamma) + beta
            else:
                down = self.adapter_down[lang_ids].to(pooled.dtype)
                up = self.adapter_up[lang_ids].to(pooled.dtype)
                pooled = pooled + torch.bmm(F.relu(torch.bmm(pooled.unsqueeze(1), down)), up).squeeze(1)
        return F.normalize(self.project(pooled).float(), p=2, dim=-1)

    def architecture(self) -> dict:
        return {"hidden": self.hidden, "embedding_dim": self.embedding_dim, "languages": self.languages,
                "conditioning": self.conditioning, "lang_dim": self.lang_dim, "adapter_rank": self.adapter_rank}


# ---------------------------------------------------------------------------
# Objectives (per-sample losses so they can be reported per language)
# ---------------------------------------------------------------------------

def instance_loss(z1, z2, temperature=0.15):
    """The existing Nabu InfoNCE (mouth_training.contrastive_loss), per batch item.

    Its mean equals contrastive_loss(z1, z2, temperature) exactly.
    """
    batch = z1.shape[0]
    z = torch.cat((z1, z2), dim=0).float()
    similarity = (z @ z.T) / temperature
    similarity.fill_diagonal_(float("-inf"))
    targets = (torch.arange(2 * batch, device=z.device) + batch) % (2 * batch)
    rows = F.cross_entropy(similarity, targets, reduction="none")
    return (rows[:batch] + rows[batch:]) / 2


def supcon_loss(z1, z2, labels, temperature=0.15):
    """Supervised contrastive loss (Khosla et al. 2020, L_out), per batch item.

    Positives: the other augmented view AND every clip in the batch with the same label id
    (here: same language + normalised word). With all labels distinct this is instance_loss.
    """
    batch = z1.shape[0]
    z = torch.cat((z1, z2), dim=0).float()
    labels = torch.cat((labels, labels), dim=0)
    eye = torch.eye(2 * batch, dtype=torch.bool, device=z.device)
    logits = ((z @ z.T) / temperature).masked_fill(eye, float("-inf"))
    log_prob = logits - torch.logsumexp(logits, dim=1, keepdim=True)
    positives = (labels[:, None] == labels[None, :]) & ~eye
    rows = -(log_prob.masked_fill(~positives, 0).sum(1) / positives.sum(1))
    return (rows[:batch] + rows[batch:]) / 2


def objective_loss(name, z1, z2, word_ids, temperature=0.15, supcon_weight=0.5):
    if name == "instance":
        return instance_loss(z1, z2, temperature)
    if name == "supcon":
        return supcon_loss(z1, z2, word_ids, temperature)
    if name == "hybrid":
        return (1 - supcon_weight) * instance_loss(z1, z2, temperature) + supcon_weight * supcon_loss(z1, z2, word_ids, temperature)
    raise ValueError(f"objective must be one of {OBJECTIVES}")


# ---------------------------------------------------------------------------
# Augmentation (explicit generator -> exactly reproducible after resume)
# ---------------------------------------------------------------------------

def augment(x, generator, mode="legacy"):
    """'legacy' = mouth_training.augment (2.5% scale jitter + 0.008 noise).

    'strong' adds time warping (speed 0.85-1.15 with random shift), in-plane rotation
    (+/-10 degrees) and anisotropic x/y scaling, which makes the same-recording
    pretext task less trivial.
    """
    b = x.shape[0]
    randn = lambda *shape: torch.randn(*shape, device=x.device, generator=generator, dtype=torch.float32)  # noqa: E731
    rand = lambda *shape: torch.rand(*shape, device=x.device, generator=generator, dtype=torch.float32)  # noqa: E731
    x = x.float()
    if mode == "strong":
        t = x.shape[1]
        speed = 0.85 + 0.30 * rand(b, 1)
        shift = (rand(b, 1) - 0.5) * 4.0
        centre = (t - 1) / 2
        pos = (centre + (torch.arange(t, device=x.device, dtype=torch.float32)[None] - centre) * speed + shift).clamp(0, t - 1)
        lo = pos.floor().long()
        hi = (lo + 1).clamp(max=t - 1)
        w = (pos - lo.float())[:, :, None, None]
        gather = lambda idx: torch.gather(x, 1, idx[:, :, None, None].expand(-1, -1, x.shape[2], x.shape[3]))  # noqa: E731
        x = gather(lo) * (1 - w) + gather(hi) * w
        angle = (rand(b) - 0.5) * (2 * math.radians(10))
        cos, sin = torch.cos(angle)[:, None, None], torch.sin(angle)[:, None, None]
        px, py = x[..., 0], x[..., 1]
        sx = 1 + (rand(b, 1, 1) - 0.5) * 0.10
        sy = 1 + (rand(b, 1, 1) - 0.5) * 0.10
        x = torch.stack(((px * cos - py * sin) * sx, (px * sin + py * cos) * sy, x[..., 2]), dim=-1)
    elif mode != "legacy":
        raise ValueError(f"augmentation must be one of {AUGMENTATIONS}")
    scale = 1 + randn(b, 1, 1, 1) * 0.025
    noise = randn(*x.shape) * 0.008
    return x * scale + noise


# ---------------------------------------------------------------------------
# Checkpoints
# ---------------------------------------------------------------------------

def atomic_torch_save(obj, path: Path):
    """Write to <path>.tmp, fsync, then os.replace: a crash can never leave a half-written checkpoint."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    with tmp.open("wb") as handle:
        torch.save(obj, handle)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(tmp, path)


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with Path(path).open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def build_from_checkpoint(ckpt: dict) -> MultilingualMouthEncoder:
    if tuple(ckpt.get("input_shape", ())) != SHAPE:
        raise ValueError(f"Checkpoint input shape {ckpt.get('input_shape')} is not {SHAPE}")
    arch = ckpt.get("architecture") or {}
    model = MultilingualMouthEncoder(hidden=int(arch.get("hidden", ckpt.get("hidden", 64))),
                                     embedding_dim=int(arch.get("embedding_dim", ckpt.get("embedding_dim", 64))),
                                     languages=arch.get("languages", ["en"]),
                                     conditioning=arch.get("conditioning", "none"),
                                     lang_dim=int(arch.get("lang_dim", 16)), adapter_rank=int(arch.get("adapter_rank", 16)))
    model.load_state_dict(ckpt["model_state"], strict=True)
    return model


def load_encoder(path: Path, device="cpu"):
    """Load a legacy English or a multilingual checkpoint -> (model in eval mode, checkpoint dict)."""
    ckpt = torch.load(Path(path), map_location="cpu", weights_only=True)
    if not isinstance(ckpt, dict) or "model_state" not in ckpt:
        raise ValueError(f"{path} is not a Nabu mouth-model checkpoint")
    mode = ckpt.get("training_mode")
    if mode not in LEGACY_MODES | {MULTILINGUAL_MODE}:
        raise ValueError(f"{path}: unknown training_mode {mode!r}")
    model = build_from_checkpoint(ckpt).to(device)
    model.eval()
    return model, ckpt


def checkpoint_languages(ckpt: dict) -> list[str]:
    """Languages whose data the checkpoint was actually trained on (legacy MultiVSR checkpoints: English)."""
    if ckpt.get("training_mode") == MULTILINGUAL_MODE:
        return [lang for lang, stats in (ckpt.get("language_stats") or {}).items() if int(stats.get("train_clips", 0)) > 0]
    return ["en"]


def init_from_english(model: MultilingualMouthEncoder, path: Path) -> dict:
    """Copy every BiGRU/projection weight from an English checkpoint; refuse partial or mismatched loads."""
    ckpt = torch.load(Path(path), map_location="cpu", weights_only=True)
    if tuple(ckpt.get("input_shape", ())) != SHAPE:
        raise ValueError(f"Incompatible init checkpoint input {ckpt.get('input_shape')}")
    source = build_from_checkpoint(ckpt)
    if (source.hidden, source.embedding_dim) != (model.hidden, model.embedding_dim):
        raise ValueError(f"Init checkpoint is hidden={source.hidden}/dim={source.embedding_dim}; model is "
                         f"hidden={model.hidden}/dim={model.embedding_dim}")
    base = {k: v for k, v in source.state_dict().items() if k.startswith(("net.", "project."))}
    if source.conditioning != "none" and source.conditioning == model.conditioning and source.languages == model.languages:
        base = source.state_dict()
    missing, unexpected = model.load_state_dict(base, strict=False)
    allowed = ("lang_embed.", "film.", "adapter_")
    if unexpected or any(not k.startswith(allowed) for k in missing):
        raise ValueError(f"Init checkpoint incompatible: missing={missing} unexpected={unexpected}")
    return {"initialized_from": str(path), "init_sha256": file_sha256(path), "init_training_mode": ckpt.get("training_mode"),
            "init_conditioning": source.conditioning, "newly_initialised": sorted(missing)}
