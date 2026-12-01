"""Shared segmentation and feature eligibility for recorded sign attempts."""

from dataclasses import dataclass

import numpy as np

from asl_core import (
    NO_SIGN,
    PAIR_RECIPE_VERSION,
    PAIR_SHAPE,
    PRE_ROLL_FRAMES,
    pair_sequence_features,
    sequence_features,
    sign_segmenter,
)

SIGN_PHASE = 1
MIN_PHASE_OVERLAP = 0.5


@dataclass
class Clip:
    session_id: str
    clip_id: int
    sign: str
    segments: list
    eligible: list
    rejections: list


def segment_clip(pixels, seconds, phases=None, *, paired_recipe=PAIR_RECIPE_VERSION):
    """Run the live segmenter without turning a truncated clip into a completed sign."""
    paired = np.shape(pixels)[1:] == PAIR_SHAPE
    segmenter = sign_segmenter(paired_recipe if paired else None)
    segments, eligible, rejections = [], [], []
    start_index = None
    for index, (points, now) in enumerate(zip(pixels, seconds, strict=True)):
        was_moving = segmenter.moving
        hand = points if paired or np.isfinite(points).all() else None
        segment = segmenter.update(hand, float(now))
        if not was_moving and segmenter.moving:
            start_index = max(0, index - PRE_ROLL_FRAMES + 1)
        if segment is not None:
            segments.append(segment)
            first = start_index if start_index is not None else index
            overlap = phases[first:first + len(segment)] if phases is not None else []
            eligible.append(
                bool(len(overlap) and np.mean(overlap == SIGN_PHASE) > MIN_PHASE_OVERLAP)
            )
        if segmenter.last_rejection:
            rejections.append(segmenter.last_rejection)
    if segmenter.moving:
        rejections.append("incomplete")
    return segments, eligible, rejections


def usable_vectors(clip, require_both=()):
    """Return exactly the examples a training clip can contribute."""
    unambiguous = len(clip.segments) == 1 and clip.eligible == [True] and not clip.rejections
    chosen = clip.segments if clip.sign == NO_SIGN or unambiguous else []
    if clip.sign in require_both:
        chosen = [s for s in chosen if s.shape[1:] == PAIR_SHAPE and np.isfinite(s).all()]
    vectors = [
        pair_sequence_features(s) if s.shape[1:] == PAIR_SHAPE else sequence_features(s)
        for s in chosen
    ]
    usable = [vector for vector in vectors if vector is not None]
    return usable
