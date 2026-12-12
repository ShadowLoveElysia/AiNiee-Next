"""Package download origins. Release metadata and integrity checks always use GitHub."""
from typing import Literal, get_args
from urllib.parse import quote


UpdateSource = Literal["github", "cnb"]
UPDATE_SOURCES = get_args(UpdateSource)
CNB_RELEASES_URL = "https://cnb.cool/ainiee-next/ainiee-next/-/releases"
DOWNLOAD_HOSTS = {
    "github": {"github.com", "api.github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"},
    "cnb": {"cnb.cool", "asset.cnb.cool"},
}


def cnb_download_url(tag: str, name: str) -> str:
    return f"{CNB_RELEASES_URL}/download/{quote(tag, safe='')}/{quote(name, safe='')}"
