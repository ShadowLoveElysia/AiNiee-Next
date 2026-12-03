from ModuleFolders.Base.Base import Base
from ModuleFolders.UserInterface.LanguageCatalog import (
    I18NLoader, detect_system_language, load_saved_interface_language,
)


def initialize_i18n(project_root):
    current_lang = load_saved_interface_language(project_root) or detect_system_language()
    i18n = I18NLoader(project_root, current_lang)
    Base.i18n = i18n
    return current_lang, i18n


def switch_runtime_language(project_root, lang):
    i18n = I18NLoader(project_root, lang)
    Base.i18n = i18n
    return i18n
