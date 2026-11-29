"""Normalize literal non-translation markers for inspection and prompt processing."""


def extract_exclusion_markers(item):
    if not isinstance(item, dict):
        return []
    markers = item.get("markers", [])
    if isinstance(markers, str):
        return [markers.strip()] if markers.strip() else []
    if isinstance(markers, (list, tuple, set)):
        return [str(marker).strip() for marker in markers if str(marker).strip()]
    return []
