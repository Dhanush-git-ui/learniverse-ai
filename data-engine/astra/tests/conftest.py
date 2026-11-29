import sys
from pathlib import Path

ASTRA_ROOT = Path(__file__).resolve().parents[1]
if str(ASTRA_ROOT) not in sys.path:
    sys.path.insert(0, str(ASTRA_ROOT))
