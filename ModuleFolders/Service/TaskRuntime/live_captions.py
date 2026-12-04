"""Wake browser streams when the controller publishes live captions."""
from contextlib import contextmanager
import threading


class LiveCaptionUpdates:
    def __init__(self):
        self._lock = threading.Lock()
        self._listeners = set()
        self._stopping = threading.Event()

    @contextmanager
    def subscribe(self, wake):
        with self._lock:
            self._listeners.add(wake)
        try:
            yield
        finally:
            with self._lock:
                self._listeners.discard(wake)

    def is_stopping(self):
        return self._stopping.is_set()

    def allow_streams(self, allowed):
        if allowed:
            self._stopping.clear()
        else:
            self._stopping.set()
            self.notify()

    def notify(self):
        with self._lock:
            listeners = tuple(self._listeners)
        for wake in listeners:
            wake()


live_caption_updates = LiveCaptionUpdates()
