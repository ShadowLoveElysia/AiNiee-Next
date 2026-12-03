"""Language catalogs and interface-language selection using the Python standard library."""
import json
import locale
import os


class I18NLoader:
    def __init__(self, project_root, lang="en"):
        self.project_root = project_root
        self.lang = lang
        self.data = {}
        self.load_language(lang)

    def load_language(self, lang):
        self.lang = lang
        path = os.path.join(self.project_root, "I18N", f"{lang}.json")
        if os.path.exists(path):
            with open(path, "r", encoding="utf-8") as file:
                self.data = json.load(file)
        elif lang != "en":
            self.load_language("en")
        else:
            self.data = {}

    def get(self, key):
        return self.data.get(key, key)


def detect_system_language():
    lang_code = ""
    try:
        lang_code = locale.getdefaultlocale()[0] or ""
    except Exception:
        try:
            lang_code = locale.getlocale()[0] or ""
        except Exception:
            lang_code = ""

    normalized = lang_code.replace("-", "_").lower()
    if normalized in ("zh_tw", "zh_hk", "zh_mo", "zh_hant"):
        return "zh_CNTW"
    if normalized.startswith("zh"):
        return "zh_CN"
    if normalized.startswith("ja"):
        return "ja"
    if normalized.startswith("ko"):
        return "ko"
    if normalized.startswith("ru"):
        return "ru"
    if normalized.startswith("es"):
        return "es"
    return "en"


def load_saved_interface_language(project_root):
    resource_dir = os.path.join(project_root, "Resource")
    root_config_path = os.path.join(resource_dir, "config.json")
    active_profile = "default"

    if os.path.exists(root_config_path):
        try:
            with open(root_config_path, "r", encoding="utf-8") as file:
                root_config = json.load(file)
            if root_config.get("interface_language"):
                return root_config.get("interface_language")
            active_profile = root_config.get("active_profile", active_profile)
        except Exception:
            pass

    profile_path = os.path.join(resource_dir, "profiles", f"{active_profile}.json")
    if not os.path.exists(profile_path):
        return None

    try:
        with open(profile_path, "r", encoding="utf-8") as file:
            config = json.load(file)
        return config.get("interface_language") or None
    except Exception:
        return None

