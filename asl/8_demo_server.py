"""Run the legacy entry point for the Nabu backend."""

import sys
from pathlib import Path

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    from run_backends import main

    main()
