# fake torch for the tests: FAKE_DEVICE=cuda|cpu decides what the tool sees
import os
class cuda:
    @staticmethod
    def is_available():
        return os.environ.get("FAKE_DEVICE", "cuda") == "cuda"
class backends:
    pass
