import os
from pathlib import Path
from functools import partial
from typing import Type

from ModuleFolders.Infrastructure.Cache.CacheManager import CacheManager
from ModuleFolders.Infrastructure.Cache.CacheProject import ProjectType
from ModuleFolders.Domain.FileReader.AutoTypeReader import AutoTypeReader
from ModuleFolders.Domain.FileReader.BaseReader import BaseSourceReader, InputConfig, ReaderInitParams
from ModuleFolders.Domain.FileReader.DirectoryReader import DirectoryReader
from ModuleFolders.Domain.FileReader.MToolReader import MToolReader
from ModuleFolders.Domain.FileReader.OfficeConversionReader import OfficeConversionDocReader
from ModuleFolders.Domain.FileReader.ParatranzReader import ParatranzReader
from ModuleFolders.Domain.FileReader.TPPReader import TPPReader
from ModuleFolders.Domain.FileReader.VntReader import VntReader
from ModuleFolders.Domain.FileReader.SrtReader import SrtReader
from ModuleFolders.Domain.FileReader.VttReader import VttReader
from ModuleFolders.Domain.FileReader.LrcReader import LrcReader
from ModuleFolders.Domain.FileReader.AssReader import AssReader
from ModuleFolders.Domain.FileReader.TxtReader import TxtReader
from ModuleFolders.Domain.FileReader.EpubReader import EpubReader
from ModuleFolders.Domain.FileReader.DocxReader import DocxReader
from ModuleFolders.Domain.FileReader.CsvReader import CsvReader
from ModuleFolders.Domain.FileReader.PptxReader import PptxReader
from ModuleFolders.Domain.FileReader.MdReader import MdReader
from ModuleFolders.Domain.FileReader.RenpyReader import RenpyReader
from ModuleFolders.Domain.FileReader.TransReader import TransReader
from ModuleFolders.Domain.FileReader.I18nextReader import I18nextReader
from ModuleFolders.Domain.FileReader.PoReader import PoReader

# Optional Readers with heavy dependencies
try:
    from ModuleFolders.Domain.FileReader.BabeldocPdfReader import BabeldocPdfReader
except ImportError:
    BabeldocPdfReader = None

from PluginScripts.IOPlugins.CustomRegistry import CustomReader


# 文件读取器(分发入口)
class FileReader():
    _PROJECT_TYPE_ALIASES = {
        "auto": ProjectType.AUTO_TYPE,
        "json": ProjectType.AUTO_TYPE,
        "excel": ProjectType.CSV,
        "xlsx": ProjectType.CSV,
        "vntext": ProjectType.VNT,
        "ainieecache": "Ainiee_cache",
        "ainiee_cache": "Ainiee_cache",
        "mobi": ProjectType.EPUB,
        "azw3": ProjectType.EPUB,
        "fb2": ProjectType.EPUB,
        "kepub": ProjectType.EPUB,
        "lit": ProjectType.EPUB,
        "lrf": ProjectType.EPUB,
        "pdb": ProjectType.EPUB,
        "pmlz": ProjectType.EPUB,
        "rb": ProjectType.EPUB,
        "rtf": ProjectType.EPUB,
        "tcr": ProjectType.EPUB,
        "txtz": ProjectType.EPUB,
        "htmlz": ProjectType.EPUB,
    }

    def __init__(self):
        self.reader_factory_dict = {}  # 工厂地图
        self._register_system_reader()

    # 初始化时，注册所有内置支持的文件/项目类型。
    def _register_system_reader(self):
        self.register_reader(TxtReader)
        self.register_reader(EpubReader)
        self.register_reader(DocxReader)
        self.register_reader(SrtReader)
        self.register_reader(VttReader)
        self.register_reader(LrcReader)
        self.register_reader(AssReader)
        self.register_reader(MdReader)
        self.register_reader(TPPReader)
        self.register_reader(TransReader)
        self.register_reader(MToolReader)
        self.register_reader(RenpyReader)
        self.register_reader(VntReader)
        self.register_reader(I18nextReader)
        self.register_reader(PoReader)
        self.register_reader(ParatranzReader)
        self.register_reader(OfficeConversionDocReader)
        self.register_reader(CsvReader)
        self.register_reader(PptxReader)
        
        # 注册 Pdf Reader (如果有)
        if BabeldocPdfReader:
            try:
                self.register_reader(BabeldocPdfReader)
            except Exception:
                pass
        
        # 注册插件式 Reader
        CustomReader.register_readers(self)

        # 检验是否有歧义
        AutoTypeReader.verify_reader_factories(self.reader_factory_dict.values())
        # 由于values是引用，最先注册和最后注册都一样
        self.register_reader(AutoTypeReader, reader_factories=self.reader_factory_dict.values())

    def register_reader(self, reader_class: Type[BaseSourceReader], **init_kwargs):
        """如果reader可注册，则根据project_type进行注册"""
        if reader_class.is_environ_supported():
            reader_factory = partial(reader_class, **init_kwargs) if init_kwargs else reader_class
            self.reader_factory_dict[reader_class.get_project_type()] = reader_factory

    def _get_reader_init_params(self, project_type, label_input_path):
        input_config = InputConfig(Path(label_input_path))
        if project_type == AutoTypeReader.get_project_type():
            reader_init_params_factory = partial(self._get_reader_init_params, label_input_path=label_input_path)
            return ReaderInitParams(input_config=input_config, reader_init_params_factory=reader_init_params_factory)
        return ReaderInitParams(input_config=input_config)

    def _normalize_project_type(self, translation_project):
        project_type = str(translation_project or "").strip()
        if not project_type:
            return AutoTypeReader.get_project_type()

        normalized_key = project_type.casefold()
        if normalized_key in self._PROJECT_TYPE_ALIASES:
            return self._PROJECT_TYPE_ALIASES[normalized_key]

        if project_type.casefold() == "ainiee_cache":
            return "Ainiee_cache"

        for supported_type in self.reader_factory_dict:
            if supported_type.casefold() == normalized_key:
                return supported_type

        return project_type

    def _supported_project_types_message(self):
        support_project_types = [*self.get_support_project_types(), "Ainiee_cache"]
        return ", ".join(support_project_types)

    def _source_reader(self, project_type, input_path, exclude_rule_str):
        reader_factory = partial(self.reader_factory_dict[project_type], **self._get_reader_init_params(project_type, input_path))
        return DirectoryReader(reader_factory, exclude_rule_str.split(','))

    def has_readable_input(self, translation_project, input_path, exclude_rule_str, *, converted_format=None):
        project_type = self._normalize_project_type(translation_project)
        source = Path(input_path)
        if project_type == "Ainiee_cache":
            return source.is_dir() and any(path.is_file() and path.stat().st_size for path in source.glob("AinieeCacheData*.json"))
        if project_type not in self.reader_factory_dict:
            return False
        loader = self._source_reader(project_type, source, exclude_rule_str)
        reader = loader.create_reader()
        loader._update_exclude_rules(reader.exclude_rules)
        if converted_format:
            return reader.can_read(source.with_suffix('.' + converted_format))
        base = source if source.is_dir() else source.parent
        files = source.rglob('*') if source.is_dir() else (source,)
        return any(path.is_file() and path.stat().st_size and not loader.is_exclude(path, base)
                   and reader.can_read(path) and (project_type != ProjectType.AUTO_TYPE or reader.can_read(path, fast=False))
                   for path in files)

    # 根据文件类型读取文件，并返回缓存对象
    def read_files (self,translation_project,label_input_path, exclude_rule_str):
        translation_project = self._normalize_project_type(translation_project)
        # 检查传入的项目类型是否已经被注册。
        if translation_project in self.reader_factory_dict:
            reader = self._source_reader(translation_project, label_input_path, exclude_rule_str)
            cache_list = reader.read_source_directory(Path(label_input_path))
        elif translation_project == "Ainiee_cache":
            cache_list = self.read_cache_files(folder_path=label_input_path)
        else:
            raise ValueError(
                f"Unsupported translation project type: {translation_project}. "
                f"Supported types: {self._supported_project_types_message()}"
            )
        return cache_list


    #读取缓存文件
    def read_cache_files(self,folder_path):
        # 获取文件夹中的所有文件
        files = os.listdir(folder_path)

        # 查找以 "CacheData" 开头且以 ".json" 结尾的文件
        json_files = [file for file in files if file.startswith("AinieeCacheData") and file.endswith(".json")]

        if not json_files:
            print(f"Error: No 'CacheData' JSON files found in folder '{folder_path}'.")
            return None

        # 选择第一个符合条件的 JSON 文件
        json_file_path = os.path.join(folder_path, json_files[0])

        # 读取 JSON 文件内容
        return CacheManager.read_from_file(json_file_path)

    def get_support_project_types(self) -> list[str]:
        # 把自动检测类型放到第一个
        return [
            AutoTypeReader.get_project_type(),
            *(project_type for project_type in self.reader_factory_dict.keys() if project_type != AutoTypeReader.get_project_type())
        ]
