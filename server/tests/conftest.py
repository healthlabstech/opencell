import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("CELLGEMMA_SKIP_LOAD", "1")


def pytest_configure(config):
    config.addinivalue_line("markers", "live: needs the running CellGemma API (set CELLGEMMA_URL)")
    config.addinivalue_line("markers", "network: needs internet access to public data sources")
