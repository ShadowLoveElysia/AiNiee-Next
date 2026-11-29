import re
from functools import lru_cache
from types import SimpleNamespace

from ModuleFolders.Base.Base import Base
from ModuleFolders.Service.TaskExecutor import TranslatorUtil
from ModuleFolders.Infrastructure.TaskConfig.TaskConfig import TaskConfig
from ModuleFolders.Domain.PromptBuilder.PromptBuilderEnum import PromptBuilderEnum
from ModuleFolders.Domain.PromptBuilder.DynamicGlossary import (
    apply_dynamic_glossary,
    filter_legacy_references_for_prompt,
)
from ModuleFolders.Domain.PromptBuilder.CharacterRecall import recall_characters
from ModuleFolders.Domain.PromptBuilder.ExclusionRules import extract_exclusion_markers
class PromptBuilder(Base):
    def __init__(self) -> None:
        super().__init__()

    # 获取默认系统提示词(未处理的)，优先从内存中读取，如果没有，则从文件中读取
    def get_system_default(config: TaskConfig, prompt_preset) -> str:
        if getattr(PromptBuilder, "common_system_zh", None) == None:
            with open("./Resource/Prompt/Translate/common_system_zh.txt", "r", encoding = "utf-8") as reader:
                PromptBuilder.common_system_zh = reader.read().strip()
        if getattr(PromptBuilder, "common_system_en", None) == None:
            with open("./Resource/Prompt/Translate/common_system_en.txt", "r", encoding = "utf-8") as reader:
                PromptBuilder.common_system_en = reader.read().strip()
        if getattr(PromptBuilder, "cot_system_zh", None) == None:
            with open("./Resource/Prompt/Translate/cot_system_zh.txt", "r", encoding = "utf-8") as reader:
                PromptBuilder.cot_system_zh = reader.read().strip()
        if getattr(PromptBuilder, "cot_system_en", None) == None:
            with open("./Resource/Prompt/Translate/cot_system_en.txt", "r", encoding = "utf-8") as reader:
                PromptBuilder.cot_system_en = reader.read().strip()
        if getattr(PromptBuilder, "think_system_zh", None) == None:
            with open("./Resource/Prompt/Translate/think_system_zh.txt", "r", encoding = "utf-8") as reader:
                PromptBuilder.think_system_zh = reader.read().strip()
        if getattr(PromptBuilder, "think_system_en", None) == None:
            with open("./Resource/Prompt/Translate/think_system_en.txt", "r", encoding = "utf-8") as reader:
                PromptBuilder.think_system_en = reader.read().strip()


        # 如果输入的是字典，则转换为命名空间
        if isinstance(config, dict):
            namespace = SimpleNamespace()
            for key, value in config.items():
                setattr(namespace, key, value)
            config = namespace

        # 构造结果
        if prompt_preset == PromptBuilderEnum.COMMON and config.target_language in ("chinese_simplified", "chinese_traditional"):
            result = PromptBuilder.common_system_zh
        elif prompt_preset == PromptBuilderEnum.COMMON and config.target_language not in ("chinese_simplified", "chinese_traditional"):
            result = PromptBuilder.common_system_en
        elif prompt_preset == PromptBuilderEnum.COT and config.target_language in ("chinese_simplified", "chinese_traditional"):
            result = PromptBuilder.cot_system_zh
        elif prompt_preset == PromptBuilderEnum.COT and config.target_language not in ("chinese_simplified", "chinese_traditional"):
            result = PromptBuilder.cot_system_en
        elif prompt_preset == PromptBuilderEnum.THINK and config.target_language in ("chinese_simplified", "chinese_traditional"):
            result = PromptBuilder.think_system_zh
        elif prompt_preset == PromptBuilderEnum.THINK and config.target_language not in ("chinese_simplified", "chinese_traditional"):
            result = PromptBuilder.think_system_en
        else:
            result = PromptBuilder.common_system_zh

        return result

    # 获取系统提示词(处理好的)
    def build_system(config: TaskConfig, source_lang: str) -> str:
        # 获取默认系统提示词
        PromptBuilder.get_system_default(config, "")

        # 语言信息转换
        en_sl, source_language, en_tl, target_language = TranslatorUtil.get_language_display_names(source_lang, config.target_language)

        # 构造结果
        if config == None:
            result = PromptBuilder.common_system_zh
        elif config.translation_prompt_selection["last_selected_id"] == PromptBuilderEnum.COMMON and config.target_language in ("chinese_simplified", "chinese_traditional"):
            result = PromptBuilder.common_system_zh
        elif config.translation_prompt_selection["last_selected_id"] == PromptBuilderEnum.COMMON and config.target_language not in ("chinese_simplified", "chinese_traditional"):
            result = PromptBuilder.common_system_en
            source_language = en_sl
            target_language = en_tl
        elif config.translation_prompt_selection["last_selected_id"] == PromptBuilderEnum.COT and config.target_language in ("chinese_simplified", "chinese_traditional"):
            result = PromptBuilder.cot_system_zh
        elif config.translation_prompt_selection["last_selected_id"] == PromptBuilderEnum.COT and config.target_language not in ("chinese_simplified", "chinese_traditional"):
            result = PromptBuilder.cot_system_en
            source_language = en_sl
            target_language = en_tl
        elif config.translation_prompt_selection["last_selected_id"] == PromptBuilderEnum.THINK and config.target_language in ("chinese_simplified", "chinese_traditional"):
            result = PromptBuilder.think_system_zh
        elif config.translation_prompt_selection["last_selected_id"] == PromptBuilderEnum.THINK and config.target_language not in ("chinese_simplified", "chinese_traditional"):
            result = PromptBuilder.think_system_en
            source_language = en_sl
            target_language = en_tl


        return result.replace("{source_language}", source_language).replace("{target_language}", target_language).strip()

    # 替换提示词文本中的源语言和目标语言占位符
    def _replace_language_placeholders(prompt_text: str, config: TaskConfig, source_lang: str) -> str:
        """
        替换提示词文本中的源语言和目标语言占位符。
        """
        # 获取语言的显示名称（本地化和英文）
        en_sl, source_language, en_tl, target_language = TranslatorUtil.get_language_display_names(source_lang, config.target_language)

        # 如果目标语言不是中文，则统一使用英文名称以获得更好的LLM兼容性
        if config.target_language not in ("chinese_simplified", "chinese_traditional"):
            source_language = en_sl
            target_language = en_tl

        # 执行替换并返回
        return prompt_text.replace("{source_language}", source_language).replace("{target_language}", target_language)

    # 构建翻译示例
    def build_translation_sample(config: TaskConfig, input_dict: dict, source_lang) -> tuple[str, str]:
        list1 = []
        list3 = []
        list2 = []
        list4 = []

        conv_source_lang = TranslatorUtil.map_language_code_to_name(source_lang)
        if conv_source_lang == 'un':
            return "", ""
            #conv_source_lang = TranslatorUtil.map_language_code_to_name(source_lang.most_common)

        # 检测原文语言是否能够构建动态示例
        if conv_source_lang not in ["japanese", "korean", "russian", "chinese_simplified", "chinese_traditional", "french",
                                "german", "spanish", "english", "indonesian"]:
            return "", ""

        # 获取自适应示例（无法构建english的）
        if conv_source_lang in ["japanese", "korean", "russian", "chinese_simplified", "chinese_traditional", "french",
                                "german", "spanish", "indonesian"]:
            list2, list4 = PromptBuilder.build_adaptive_translation_sample(config, input_dict, conv_source_lang)

        # 将两个列表合并
        combined_list = list1 + list2
        combined_list2 = list3 + list4

        # 如果前面都没能构成动态示例，则根据语言添加基础示例
        if not combined_list:
            base_example = {
                "base": {
                    "japanese": "例示テキスト",
                    "korean": "예시 텍스트",
                    "russian": "Пример текста",
                    "chinese_simplified": "示例文本",
                    "chinese_traditional": "翻譯示例文本",
                    "english": "Sample Text",
                    "spanish": "Texto de ejemplo",
                    "french": "Exemple de texte",
                    "german": "Beispieltext",
                    "indonesian": "Contoh Teks",
                }
            }

            # 如果没有对应的示例语言，默认使用英文
            source_base_example = base_example["base"].get(conv_source_lang, "Sample Text")
            combined_list.append(source_base_example)
            combined_list2.append(base_example["base"].get(config.target_language, "Sample Text"))

        # 限制示例总数量为3个，如果多了，则从最后往前开始削减
        if len(combined_list) > 3:
            combined_list = combined_list[:3]
            combined_list2 = combined_list2[:3]

        # 创建空字典
        source_dict = {}
        target_dict = {}
        source_str = ""
        target_str = ""

        # 遍历合并后的列表，并创建键值对
        for index, value in enumerate(combined_list):
            source_dict[str(index)] = value
        for index, value in enumerate(combined_list2):
            target_dict[str(index)] = value

        # 将原文本字典转换成行文本，并加上数字序号
        if source_dict:

            # 构建原文示例
            numbered_lines = []
            for index, line in enumerate(source_dict.values()):
                # 检查是否为多行文本
                if "\n" in line:
                    lines = line.split("\n")
                    numbered_text = f"{index + 1}.[\n"
                    total_lines = len(lines)
                    for sub_index, sub_line in enumerate(lines):
                        numbered_text += f'"{index + 1}.{total_lines - sub_index}.,{sub_line}",\n'
                    numbered_text = numbered_text.rstrip('\n')
                    numbered_text = numbered_text.rstrip(',')
                    numbered_text += f"\n]"  # 用json.dumps会影响到原文的转义字符
                    numbered_lines.append(numbered_text)
                else:
                    # 单行文本直接添加序号
                    numbered_lines.append(f"{index + 1}.{line}")

            source_str = "\n".join(numbered_lines)


            # 构建译文示例
            target_numbered_lines = []
            for index, line in enumerate(target_dict.values()):
                # 检查是否为多行文本
                if "\n" in line:
                    lines = line.split("\n")
                    numbered_text = f"{index + 1}.[\n"
                    total_lines = len(lines)
                    for sub_index, sub_line in enumerate(lines):
                        numbered_text += f'"{index + 1}.{total_lines - sub_index}.,{sub_line}",\n'
                    numbered_text = numbered_text.rstrip('\n')
                    numbered_text = numbered_text.rstrip(',')
                    numbered_text += f"\n]"  # 用json.dumps会影响到原文的转义字符
                    target_numbered_lines.append(numbered_text)
                else:
                    # 单行文本直接添加序号
                    target_numbered_lines.append(f"{index + 1}.{line}")


            target_str = "\n".join(target_numbered_lines)



        return source_str, target_str

    # 辅助函数，清除列表过多相似的元素
    def clean_list(lst) -> list[str]:
        # 函数用于删除集合中的数字
        def remove_digits(s) -> set:
            return set(filter(lambda x: not x.isdigit(), s))

        # 函数用于计算两个集合之间的差距
        def set_difference(s1, s2) -> int:
            return len(s1.symmetric_difference(s2))

        # 删除每个元素中的数字，并得到一个由集合组成的列表
        sets_list = [remove_digits(s) for s in lst]

        # 初始化聚类列表
        clusters = []

        # 遍历集合列表，将元素分配到相应的聚类中
        for s, original_str in zip(sets_list, lst):
            found_cluster = False
            for cluster in clusters:
                if set_difference(s, cluster[0][0]) < 3:
                    cluster.append((s, original_str))
                    found_cluster = True
                    break
            if not found_cluster:
                clusters.append([(s, original_str)])

        # 从每个聚类中提取一个元素，组成新的列表
        result = [cluster[0][1] for cluster in clusters]

        return result

    # 辅助函数，重新调整列表中翻译示例的后缀数字
    def replace_and_increment(items, prefix) -> list[str]:
        pattern = re.compile(r"{}(\d{{1,2}})".format(re.escape(prefix)))  # 使用双括号来避免KeyError
        result = []  # 用于存储结果的列表
        n = 0
        p = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z']

        for item in items:
            if pattern.search(item):  # 如果在元素中找到匹配的模式
                new_item = item
                j = 1  # 初始化 j
                while True:

                    # 正则匹配
                    match = pattern.search(new_item)

                    # 如果没有匹配到，退出
                    if not match:
                        break

                    # 防止列表循环越界
                    if n >= 24:
                        #print("bug")
                        n = 0

                    # 替换示例文本后缀
                    new_item = new_item[:match.start()] + f"{prefix}{p[n]}-{j}" + new_item[match.end():]

                    # 在每次替换后递增 j
                    j += 1

                # 替换完之后添加进结果列表
                result.append(new_item)

                # 变量n递增
                n += 1
            else:
                result.append(item)  # 如果没有匹配，将原始元素添加到结果列表

        return result  # 返回修改后的列表

    # 构建相似格式翻译示例
    def build_adaptive_translation_sample(config: TaskConfig, input_dict: dict, conv_source_lang: str) -> tuple[list[str], list[str]]:
        # 输入字典示例
        # ex_dict = {
        #     "0": "こんにちは，こんにちは。こんにちは#include <iostream>",
        #     "1": "55345こんにちは",
        #     "2": "こんにちはxxxx！",
        #     "3": "こんにちは",
        # }

        # 输出列表1示例
        # ex_dict = [
        #     "原文テキストA-1，原文テキストA-2。原文テキストA-3#include <iostream>",
        #     "55345原文テキストB-1",
        #     "原文テキストC-1xxxx！",
        # ]

        # 输出列表2示例
        # ex_dict = [
        #     "译文文本A-1，译文文本A-2。译文文本A-3#include <iostream>",
        #     "55345译文文本B-1",
        #     "译文文本C-1xxxx！",
        # ]

        # 定义不同语言的正则表达式
        patterns_all = {
            "japanese": re.compile(
                r"["
                r"\u3041-\u3096"  # 平假名
                r"\u30A0-\u30FF"  # 片假名
                r"\u4E00-\u9FAF"  # 汉字
                "]+",
                re.UNICODE,
            ),
            "korean": re.compile(r"[\uAC00-\uD7AF]+", re.UNICODE),  # 韩文字母
            "russian": re.compile(r"[\u0400-\u04FF]+", re.UNICODE),  # russian字母
            "chinese_simplified": re.compile(r"[\u4E00-\u9FA5]+", re.UNICODE),  # 简体中文
            "chinese_traditional": re.compile(r"[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+", re.UNICODE),
            "spanish": re.compile(
                r"[a-zA-ZÁÉÍÓÚÑáéíóúñÜü]+",  # 覆盖spanish特殊字符
                re.UNICODE
            ),
            "french": re.compile(
                r"[a-zA-ZÀ-ÿ]+",  # 覆盖所有法语重音字符
                re.UNICODE
            ),
            "german": re.compile(
                r"[a-zA-ZÄÖÜäöüß]+",  # 德语特殊字符
                re.UNICODE
            ),
            "indonesian": re.compile( # 印尼语的正则表达式
                r"[a-zA-ZÀ-ÿ]+",      # 使用一个通用的拉丁字母匹配模式
                re.UNICODE
            ),
        }

        # 定义不同语言的翻译示例
        text_all = {
            "japanese": "例示テキスト",
            "korean": "예시 텍스트",
            "russian": "Пример текста",
            "chinese_simplified": "示例文本",
            "chinese_traditional": "翻譯示例文本",
            "english": "Sample Text",
            "spanish": "Texto de ejemplo",
            "french": "Exemple de texte",
            "german": "Beispieltext",
            "indonesian": "Contoh Teks",
        }

        # 根据输入选择正则表达式与翻译文本
        pattern = patterns_all[conv_source_lang]
        source_text = text_all[conv_source_lang]
        translated_text = text_all[config.target_language]

        source_list, translated_list = [], []
        counter = 1  # 统一计数器保证编号同步

        for value in input_dict.values():
            if pattern.search(value):
                # 使用相同计数器生成编号
                src = pattern.sub(lambda _: f"{source_text}{counter}", value)
                trans = pattern.sub(lambda _: f"{translated_text}{counter}", value)
                source_list.append(src)
                translated_list.append(trans)
                counter += 1

        # 优化过滤逻辑
        def filter_func(items, text):
            return [item for item in items
                    if (not item.startswith(text)  # 排除纯示例开头的项
                        or not any(c.isdigit() for c in item[-3:]))  # 排除末尾3字符含数字的项
                    and len(item) <= 80]  #过滤不超过设定长度的项

        # 清理和重新编号
        source_cleaned = PromptBuilder.clean_list(filter_func(source_list, source_text))
        trans_cleaned = PromptBuilder.clean_list(filter_func(translated_list, translated_text))

        # 最终编号处理
        return (
            PromptBuilder.replace_and_increment(source_cleaned, source_text),
            PromptBuilder.replace_and_increment(trans_cleaned, translated_text)
        )

    # 构建原文
    def build_source_text(config: TaskConfig, source_text_dict: dict) -> str:
        numbered_lines = []
        for index, line in enumerate(source_text_dict.values()):
            # 检查是否为多行文本
            if "\n" in line:
                lines = line.split("\n")  # 需要与回复提取的行分割方法一致
                numbered_text = f"{index + 1}.[\n"
                total_lines = len(lines)
                for sub_index, sub_line in enumerate(lines):
                    # 不去除空白内容，保留\r其他平台的换行符，虽然AI回复不一定保留...
                    # 仅当 **只有一个** 尾随空格时才去除
                    sub_line = sub_line[:-1] if re.match(r'.*[^ ] $', sub_line) else sub_line
                    numbered_text += f'"{index + 1}.{total_lines - sub_index}.,{sub_line}",\n'
                numbered_text = numbered_text.rstrip('\n')
                numbered_text = numbered_text.rstrip(',')
                numbered_text += f"\n]"  # 用json.dumps会影响到原文的转义字符
                numbered_lines.append(numbered_text)
            else:
                # 单行文本直接添加序号
                numbered_lines.append(f"{index + 1}.{line}")

        source_text_str = "\n".join(numbered_lines)

        return source_text_str

    # 构造术语表
    def find_glossary_matches(glossary_data: list, full_text: str) -> list:
        result = []
        seen_keys = set()

        for item in glossary_data:
            if not isinstance(item, dict):
                continue
            src = item.get("src", "")
            if not src:
                continue
            # Use the same boundary and inflection-aware matcher for the
            # preflight check; a literal substring check would skip entries
            # such as ``book`` when the text only contains ``books``.
            if not any(PromptBuilder._iter_glossary_term_matches(full_text, src)):
                continue

            found_texts = set(match.group(0) for match in PromptBuilder._iter_glossary_term_matches(full_text, src))
            for match_text in found_texts:
                if not match_text:
                    continue
                key = (match_text, item.get("dst"))
                if key in seen_keys:
                    continue
                new_entry = item.copy()
                new_entry["src"] = match_text
                result.append(new_entry)
                seen_keys.add(key)

        return result

    def glossary_term_exists(text: str, term: str) -> bool:
        if not text or not term:
            return False
        return any(PromptBuilder._iter_glossary_term_matches(text, term))

    def _iter_glossary_term_matches(text: str, term: str):
        if not text or not term:
            return iter(())
        return PromptBuilder._compile_glossary_term_pattern(term).finditer(text)

    @staticmethod
    @lru_cache(maxsize=4096)
    def _compile_glossary_term_pattern(term: str):
        flags = re.IGNORECASE if PromptBuilder._should_ignore_glossary_case(term) else 0
        return re.compile(PromptBuilder._build_glossary_term_pattern(term), flags)

    def _should_ignore_glossary_case(term: str) -> bool:
        return any(char.isascii() and char.isalpha() for char in term)

    def _build_glossary_term_pattern(term: str) -> str:
        variants = PromptBuilder._english_glossary_variants(term)
        if not variants:
            variants = (term,)

        patterns = []
        for variant in variants:
            escaped = re.escape(variant)
            if not any(char.isascii() and (char.isalnum() or char in "_+-#.") for char in variant):
                patterns.append(escaped)
                continue

            prefix_chars = r"A-Za-z0-9_"
            suffix_chars = r"A-Za-z0-9_"
            if variant[0].isascii() and not (variant[0].isalnum() or variant[0] == "_"):
                prefix_chars += re.escape(variant[0])
            if variant[-1].isascii() and not (variant[-1].isalnum() or variant[-1] == "_"):
                suffix_chars += re.escape(variant[-1])
            prefix = rf"(?<![{prefix_chars}])"
            suffix = rf"(?![{suffix_chars}])"
            patterns.append(f"{prefix}{escaped}{suffix}")

        if len(patterns) == 1:
            return patterns[0]
        return "(?:" + "|".join(patterns) + ")"

    @staticmethod
    @lru_cache(maxsize=4096)
    def _english_glossary_variants(term: str) -> tuple[str, ...]:
        """Return conservative English inflections for a single ASCII term.

        Glossary matching still uses exact word boundaries. Inflections are only
        generated for plain English words, so Japanese, Chinese, mixed-script,
        and phrase entries retain their previous literal matching behaviour.
        """
        if not term or not re.fullmatch(r"[A-Za-z]+", term):
            return ()

        word = term.lower()
        if len(word) < 3:
            return ()

        variants = {term}
        irregular = {
            "child": "children",
            "person": "people",
            "man": "men",
            "woman": "women",
            "mouse": "mice",
            "goose": "geese",
            "tooth": "teeth",
            "foot": "feet",
            "ox": "oxen",
        }
        if word in irregular:
            variants.add(irregular[word])

        if word.endswith("is"):
            variants.add(word[:-2] + "es")
        elif word.endswith(("s", "x", "z", "ch", "sh")):
            variants.add(word + "es")
        elif word.endswith("y") and len(word) > 1 and word[-2] not in "aeiou":
            variants.add(word[:-1] + "ies")
        else:
            variants.add(word + "s")

        if word.endswith("y") and len(word) > 1 and word[-2] not in "aeiou":
            variants.add(word[:-1] + "ied")
        elif word.endswith("e"):
            variants.add(word + "d")
        else:
            variants.add(word + "ed")

        if word.endswith("e") and not word.endswith(("ee", "ye")):
            variants.add(word[:-1] + "ing")
        else:
            variants.add(word + "ing")
            # Handle frequent one-syllable CVC verbs (run -> running).
            if (
                len(word) >= 3
                and word[-1] not in "wxy"
                and word[-1] not in "aeiou"
                and word[-2] in "aeiou"
                and word[-3] not in "aeiou"
            ):
                variants.add(word + word[-1] + "ing")

        # Preserve the user's spelling for the exact entry; generated forms
        # are lower-case and matching remains case-insensitive.
        variants.discard(word)
        return tuple(dict.fromkeys((term, *sorted(variants))))

    def normalize_translation_memory_source(text: str, min_length: int = 8) -> str:
        normalized = str(text or "").replace("\r\n", "\n").replace("\r", "\n").strip()
        if len(normalized) < min_length:
            return ""
        return normalized

    def build_translation_memory_prompt(config: TaskConfig, references: list[dict] | None) -> str:
        if not references:
            return ""

        lines = []
        for reference in references:
            if not isinstance(reference, dict):
                continue
            src = str(reference.get("src") or "").strip()
            dst = str(reference.get("dst") or "").strip()
            if src and dst:
                lines.append((src, dst))

        if not lines:
            return ""

        if config.target_language in ("chinese_simplified", "chinese_traditional"):
            profile = (
                "\n###重复原文译文参考\n"
                "以下原文在此前已经成功翻译过。当前批次遇到完全相同原文时，优先参考此前译文以保持一致；"
                "如果当前上下文确实需要调整，可以做最小必要调整。不要把这些译文套用到其他不同原文。\n"
            )
            for src, dst in lines:
                profile += f"原文：{src}\n此前译文：{dst}\n"
            return profile

        profile = (
            "\n### Repeated Source Translation Memory\n"
            "The following source text has already been translated successfully. When the current batch contains the exact same source text, "
            "prefer the previous translation for consistency; make only minimal context-required adjustments. Do not apply these translations to different source text.\n"
        )
        for src, dst in lines:
            profile += f"Source: {src}\nPrevious translation: {dst}\n"
        return profile

    def build_glossary_prompt(config: TaskConfig, input_dict: dict) -> str:
        if getattr(config, "dynamic_glossary_switch", False):
            apply_dynamic_glossary(config, getattr(config, "dynamic_glossary_volume", None))
        filter_legacy_references_for_prompt(config)

        # 将输入字典中的所有值合并为一个字符串，方便正则全局匹配
        full_text = "\n".join(input_dict.values())
        result = PromptBuilder.find_glossary_matches(config.prompt_dictionary_data, full_text)

        # 数据校验
        if len(result) == 0:
            return ""

        # 避免空的默认内容
        if len(result) == 1 and (result[0]["src"] == ""):
            return ""

        # 初始化变量，以免出错
        glossary_prompt_lines = []

        if config.target_language in ("chinese_simplified", "chinese_traditional"):
            # 添加开头
            glossary_prompt_lines.append(
                "\n###术语表"
                + "\n" + "原文|译文|备注"
            )

            # 添加数据
            for v in result:
                glossary_prompt_lines.append(f"{v.get("src")}|{v.get("dst")}|{v.get("info") if v.get("info") != "" else " "}")

        else:
            # 添加开头
            glossary_prompt_lines.append(
                "\n###Glossary"
                + "\n" + "Original Text|Translation|Remarks"
            )

            # 添加数据
            for v in result:
                glossary_prompt_lines.append(f"{v.get("src")}|{v.get("dst")}|{v.get("info") if v.get("info") != "" else " "}")


        # 拼接成最终的字符串
        glossary_prompt = "\n".join(glossary_prompt_lines)

        return glossary_prompt

    # 构造禁翻表
    def build_ntl_prompt(config: TaskConfig, source_text_dict) -> str:
        filter_legacy_references_for_prompt(config)

        # 获取禁翻表内容
        exclusion_list_data = config.exclusion_list_data.copy()


        exclusion_dict = {}  # 用字典存储并自动去重
        texts = list(source_text_dict.values())

        # 处理正则匹配
        for element in exclusion_list_data:
            regex = element.get("regex") or ""
            regex = regex.strip() if isinstance(regex, str) else ""
            info = element.get("info", "")

            # 检查是否写正则，如果写了，只处理正则
            if regex:
                # 避免错误正则，导致崩溃
                try:
                    # 编译正则表达式字符串为模式对象
                    pattern = re.compile(regex)
                    # 寻找文本中所有符合正则的文本内容
                    for text in texts:
                        for match in pattern.finditer(text):
                            markers = match.group(0)
                            # 避免重复添加
                            if markers not in exclusion_dict:
                                exclusion_dict[markers] = info
                except re.error:
                    pass
            # 没写正则，只处理标记符
            else:
                for marker in extract_exclusion_markers(element):
                    if marker not in exclusion_dict and any(marker in text for text in texts):
                        exclusion_dict[marker] = info

        # 检查内容是否为空
        if not exclusion_dict :
            return ""

        # 构建结果字符串
        if config.target_language in ("chinese_simplified", "chinese_traditional"):
            result = "\n###禁翻表，以下特殊标记符无需翻译"+ "\n特殊标记符|备注"
        else:
            result = "\n###Non-Translation List,Leave the following marked content untranslated"+ "\nSpecial marker|Remarks"

        for markers, info in exclusion_dict.items():
            result += f"\n{markers}|{info}" if info else f"\n{markers}|"

        return result

    # 构造角色设定
    def build_characterization(
        config: TaskConfig,
        input_dict: dict,
        character_recall_previous_text_list: list[str] = None,
        character_recall_lookahead_text_list: list[str] = None,
    ) -> str:
        if getattr(config, "dynamic_glossary_switch", False):
            apply_dynamic_glossary(config, getattr(config, "dynamic_glossary_volume", None))
        filter_legacy_references_for_prompt(config)

        # 将数据存储到中间字典中
        dictionary = {}
        for v in config.characterization_data:
            dictionary[v.get("original_name", "")] = v

        if getattr(config, "character_recall_switch", True):
            recall_result = recall_characters(
                list(dictionary.values()),
                input_dict,
                character_recall_previous_text_list,
                character_recall_lookahead_text_list,
                config,
            )
            return PromptBuilder._format_character_recall_profile(config, recall_result)

        # 筛选，如果该key在发送文本中，则存储进新字典中
        temp_dict = {}
        for key_a, value_a in dictionary.items():
            # 确定匹配关键词：优先处理[Separator]手动分割，其次处理空格或点号自动分割
            keywords = [key_a]
            if "[Separator]" in key_a:
                keywords = key_a.split("[Separator]")
            elif " " in key_a or "." in key_a:
                keywords = re.split(r'[ .]', key_a)
                #清洗
            keywords = [k.strip() for k in keywords if k.strip()]

            # 遍历待翻译文本，只要任意关键词（非空）命中，即加入角色表
            is_match = False
            for _, value_b in input_dict.items():
                for keyword in keywords:
                    if keyword and keyword in value_b:
                        temp_dict[key_a] = value_a
                        is_match = True
                        break
                if is_match:
                    break

        # 如果没有含有字典内容
        if temp_dict == {}:
            return ""

        if config.target_language in ("chinese_simplified", "chinese_traditional"):
            profile = "\n###角色介绍"
            for key, value in temp_dict.items():
                original_name = value.get("original_name", "").replace("[Separator]", "")
                translated_name = value.get("translated_name")
                gender = value.get("gender")
                age = value.get("age")
                personality = value.get("personality")
                speech_style = value.get("speech_style")
                aliases = PromptBuilder._format_aliases(value.get("aliases") or value.get("alias") or value.get("nicknames") or value.get("other_names"))
                pronouns = value.get("pronouns")
                speech_quirks = value.get("speech_quirks")
                additional_info = value.get("additional_info")

                profile += f"\n【{original_name}】"
                if translated_name:
                    profile += f"\n- 译名：{translated_name}"

                if aliases:
                    profile += f"\n- 原文别名/称呼：{aliases}"

                if gender:
                    profile += f"\n- 性别：{gender}"

                if age:
                    profile += f"\n- 年龄：{age}"

                if personality:
                    profile += f"\n- 性格：{personality}"

                if speech_style:
                    profile += f"\n- 说话方式：{speech_style}"

                if pronouns:
                    profile += f"\n- 第一/第二人称：{pronouns}"

                if speech_quirks:
                    profile += f"\n- 口癖/语尾：{speech_quirks}"

                if additional_info:
                    profile += f"\n- 补充信息：{additional_info}"

                profile += "\n"

        else:
            profile = "\n###Character Introduction"
            for key, value in temp_dict.items():
                original_name = value.get("original_name", "").replace("[Separator]", "")
                translated_name = value.get("translated_name")
                gender = value.get("gender")
                age = value.get("age")
                personality = value.get("personality")
                speech_style = value.get("speech_style")
                aliases = PromptBuilder._format_aliases(value.get("aliases") or value.get("alias") or value.get("nicknames") or value.get("other_names"))
                pronouns = value.get("pronouns")
                speech_quirks = value.get("speech_quirks")
                additional_info = value.get("additional_info")

                profile += f"\n[{original_name}]"
                if translated_name:
                    profile += f"\n- Translated_name: {translated_name}"

                if aliases:
                    profile += f"\n- Source aliases: {aliases}"

                if gender:
                    profile += f"\n- Gender: {gender}"

                if age:
                    profile += f"\n- Age: {age}"

                if personality:
                    profile += f"\n- Personality: {personality}"

                if speech_style:
                    profile += f"\n- Speech_style: {speech_style}"

                if pronouns:
                    profile += f"\n- Pronouns: {pronouns}"

                if speech_quirks:
                    profile += f"\n- Speech quirks: {speech_quirks}"

                if additional_info:
                    profile += f"\n- Additional_info: {additional_info}"

                profile += "\n"

        return profile

    # 构造背景设定
    def build_world_building(config: TaskConfig) -> str:
        if getattr(config, "dynamic_glossary_switch", False):
            apply_dynamic_glossary(config, getattr(config, "dynamic_glossary_volume", None))

        # 获取自定义内容
        world_building = config.world_building_content

        if config.target_language in ("chinese_simplified", "chinese_traditional"):
            profile = "\n###背景设定"

            profile += f"\n{world_building}\n"

        else:
            profile = "\n###Background Setting"

            profile += f"\n{world_building}\n"

        return profile

    # 构造文风要求
    def build_writing_style(config: TaskConfig) -> str:
        if getattr(config, "dynamic_glossary_switch", False):
            apply_dynamic_glossary(config, getattr(config, "dynamic_glossary_volume", None))

        # 获取自定义内容
        writing_style = config.writing_style_content

        if config.target_language in ("chinese_simplified", "chinese_traditional"):
            profile = "\n###翻译风格"

            profile += f"\n{writing_style}\n"

        else:
            profile = "\n###Writing Style"

            profile += f"\n{writing_style}\n"

        return profile

    # 构建翻译示例
    def build_translation_example(config: TaskConfig) -> str:
        filter_legacy_references_for_prompt(config)
        data = [
            item for item in (config.translation_example_data or [])
            if isinstance(item, dict)
            and isinstance(item.get("src"), str) and item["src"].strip()
            and isinstance(item.get("dst"), str) and item["dst"].strip()
        ]

        # 数据校验
        if len(data) == 0:
            return ""

        # 构建翻译示例字符串
        if config.target_language in ("chinese_simplified", "chinese_traditional"):
            translation_example = "\n###翻译示例\n"

        else:
            translation_example = "\n###Translation Example\n"

        for index, pair in enumerate(data, start=1):
            # 使用解构赋值提升可读性
            original = pair.get("src", "")
            translated = pair.get("dst", "")

            # 添加换行符（首行之后才添加）
            if index > 1:
                translation_example += "\n"

            # 使用更严谨的字符串格式化
            if config.target_language in ("chinese_simplified", "chinese_traditional"):
                translation_example += f"  -原文{index}：{original}\n  -译文{index}：{translated}"

            else:
                translation_example += f"  -Original {index}: {original}\n  -Translation {index}: {translated}"

        return translation_example

    # 携带原文上文
    def build_pre_text(config: TaskConfig, input_list: list[str]) -> str:
        if config.target_language in ("chinese_simplified", "chinese_traditional"):
            profile = "###上文内容\n"
            profile += "<previous>\n"

        else:
            profile = "###Previous text\n"
            profile += "<previous>\n"

        # 使用列表推导式，转换为字符串列表
        formatted_rows = [item for item in input_list]

        # 使用换行符将列表元素连接成一个字符串
        profile += f"{"\n".join(formatted_rows)}\n"

        profile += "</previous>\n"

        return profile

    # 携带原文上下文（用于上下文增强）
    def build_source_context(config: TaskConfig, input_list: list[str]) -> str:
        if config.target_language in ("chinese_simplified", "chinese_traditional"):
            profile = "###原文上下文（供参考，帮助理解段落连贯性）\n"
            profile += "<source_context>\n"
        else:
            profile = "###Source Context (for reference, to help understand paragraph continuity)\n"
            profile += "<source_context>\n"

        formatted_rows = [item for item in input_list]
        profile += f"{"\n".join(formatted_rows)}\n"
        profile += "</source_context>\n"

        return profile

    def _format_character_recall_profile(config: TaskConfig, recall_result: dict) -> str:
        strong_items = recall_result.get("strong", []) if isinstance(recall_result, dict) else []
        candidate_items = recall_result.get("candidates", []) if isinstance(recall_result, dict) else []
        if not strong_items and not candidate_items:
            return ""

        if config.target_language in ("chinese_simplified", "chinese_traditional"):
            profile = ""
            if strong_items:
                profile += "\n###本段明确相关角色"
                for item in strong_items:
                    profile += PromptBuilder._format_character_profile_item(config, item.get("character"), include_full=True)

            if candidate_items:
                profile += (
                    "\n###近邻上下文候选角色"
                    "\n以下角色只是在当前片段附近出现，可能与当前说话人或被指代对象有关。"
                    "只有当原文证据吻合时才使用，不要把其口癖或语气强行套给其他角色。"
                )
                for item in candidate_items:
                    profile += PromptBuilder._format_character_profile_item(config, item.get("character"), include_full=False)
            return profile

        profile = ""
        if strong_items:
            profile += "\n###Clearly Relevant Characters In This Segment"
            for item in strong_items:
                profile += PromptBuilder._format_character_profile_item(config, item.get("character"), include_full=True)

        if candidate_items:
            profile += (
                "\n###Nearby Context Candidate Characters"
                "\nThese characters only appear near the current segment and may be relevant to the speaker or referenced person. "
                "Use them only when the source evidence matches; do not force their speech quirks or tone onto other characters."
            )
            for item in candidate_items:
                profile += PromptBuilder._format_character_profile_item(config, item.get("character"), include_full=False)
        return profile

    def _format_character_profile_item(config: TaskConfig, value: dict, include_full: bool = True) -> str:
        if not isinstance(value, dict):
            return ""

        original_name = str(value.get("original_name", "") or "").replace("[Separator]", "")
        if not original_name:
            return ""

        translated_name = value.get("translated_name")
        aliases = PromptBuilder._format_aliases(value.get("aliases") or value.get("alias") or value.get("nicknames") or value.get("other_names"))
        gender = value.get("gender")
        age = value.get("age")
        personality = value.get("personality")
        speech_style = value.get("speech_style")
        pronouns = value.get("pronouns")
        speech_quirks = value.get("speech_quirks")
        additional_info = value.get("additional_info")

        if config.target_language in ("chinese_simplified", "chinese_traditional"):
            profile = f"\n【{original_name}】"
            if translated_name:
                profile += f"\n- 译名：{translated_name}"
            if aliases:
                profile += f"\n- 原文别名/称呼：{aliases}"
            if pronouns:
                profile += f"\n- 第一/第二人称：{pronouns}"
            if speech_quirks:
                profile += f"\n- 口癖/语尾：{speech_quirks}"
            if speech_style:
                profile += f"\n- 说话方式：{speech_style}"
            if include_full:
                if gender:
                    profile += f"\n- 性别：{gender}"
                if age:
                    profile += f"\n- 年龄：{age}"
                if personality:
                    profile += f"\n- 性格：{personality}"
                if additional_info:
                    profile += f"\n- 补充信息：{additional_info}"
            return profile + "\n"

        profile = f"\n[{original_name}]"
        if translated_name:
            profile += f"\n- Translated_name: {translated_name}"
        if aliases:
            profile += f"\n- Source aliases: {aliases}"
        if pronouns:
            profile += f"\n- Pronouns: {pronouns}"
        if speech_quirks:
            profile += f"\n- Speech quirks: {speech_quirks}"
        if speech_style:
            profile += f"\n- Speech_style: {speech_style}"
        if include_full:
            if gender:
                profile += f"\n- Gender: {gender}"
            if age:
                profile += f"\n- Age: {age}"
            if personality:
                profile += f"\n- Personality: {personality}"
            if additional_info:
                profile += f"\n- Additional_info: {additional_info}"
        return profile + "\n"

    def _format_aliases(value) -> str:
        if value is None:
            return ""
        if isinstance(value, (list, tuple, set)):
            raw_items = value
        else:
            text = str(value or "").strip()
            if not text:
                return ""
            raw_items = re.split(r"[,;|/，、；／\n]+", text.replace("[Separator]", "\n"))

        aliases = []
        seen = set()
        for item in raw_items:
            alias = str(item or "").strip()
            if not alias:
                continue
            marker = alias.casefold()
            if marker in seen:
                continue
            seen.add(marker)
            aliases.append(alias)
        return "、".join(aliases)

    def build_translation_consistency_instruction(config: TaskConfig) -> str:
        if config.target_language in ("chinese_simplified", "chinese_traditional"):
            return (
                "\n###翻译一致性增强模式\n"
                "- 你必须通过工具调用提交结果，不能直接输出普通回复。\n"
                "- 工具中的 translation 字段必须只包含最终译文，并用 <textarea>...</textarea> 包裹。\n"
                "- story_summary 字段必须返回截至当前批次的累计剧情梗概。\n"
                "- character_info 字段必须返回截至当前批次的累计人物信息、称呼、关系与状态变化。\n"
                "- 如果本批次没有新增信息，也要返回整理后的累计版本，不要留空。"
            )

        return (
            "\n### Translation Consistency Enhancement Mode\n"
            "- You must submit the result via the provided tool call instead of a normal assistant reply.\n"
            "- The translation field must contain only the final translation wrapped in <textarea>...</textarea>.\n"
            "- The story_summary field must return the cumulative story summary up to the current batch.\n"
            "- The character_info field must return cumulative character notes, naming, relationships, and status changes.\n"
            "- If this batch adds nothing new, still return the consolidated cumulative version instead of leaving it empty."
        )

    def build_translation_consistency_context(config: TaskConfig, consistency_context: dict | None) -> str:
        if not consistency_context:
            return ""

        story_summary = str(consistency_context.get("story_summary") or "").strip()
        character_info = str(consistency_context.get("character_info") or "").strip()

        if not story_summary and not character_info:
            return ""

        if config.target_language in ("chinese_simplified", "chinese_traditional"):
            profile = "\n###连续性参考（来自前文已翻译内容，仅供保持译名和叙事一致）"
            if story_summary:
                profile += f"\n####累计剧情梗概\n{story_summary}"
            if character_info:
                profile += f"\n####累计人物信息\n{character_info}"
            profile += "\n"
            return profile

        profile = "\n### Continuity Reference (from previous translated batches, keep naming and narrative consistent)"
        if story_summary:
            profile += f"\n#### Cumulative Story Summary\n{story_summary}"
        if character_info:
            profile += f"\n#### Cumulative Character Notes\n{character_info}"
        profile += "\n"
        return profile

    # 构建用户示例前文
    def build_userExamplePrefix(config: TaskConfig) -> str:
        # 根据中文开关构建
        if config.target_language in ("chinese_simplified", "chinese_traditional"):
            profile = "###这是你接下来的翻译任务，原文文本如下\n"
        else:
            profile = "###This is your next translation task, the original text is as follows\n"

        return profile

    # 构建模型示例前文
    def build_modelExamplePrefix(config: TaskConfig) -> str:
        # 根据中文开关构建
        if config.target_language in ("chinese_simplified", "chinese_traditional"):
            # 非cot的构建
            profile = "我完全理解了翻译的要求与原则，我将遵循您的指示进行翻译，以下是对原文的翻译:\n"

        else:
            # Non-CoT prompt construction
            profile = "I have fully understood the translation requirements and principles. I will follow your instructions to perform the translation. Below is my translation of the original text:\n"

        return profile

    # 构建翻译前文:
    def build_userQueryPrefix(config: TaskConfig) -> str:
        # 根据中文开关构建
        if config.target_language in ("chinese_simplified", "chinese_traditional"):
            profile = " ###这是你接下来的翻译任务，原文文本如下\n"
        else:
            profile = " ###This is your next translation task, the original text is as follows\n"
        return profile

    # 构建预输入回复的前文
    def build_modelResponsePrefix(config: TaskConfig) -> str:
        # 根据中文开关构建
        if config.target_language in ("chinese_simplified", "chinese_traditional"):
            profile = "我完全理解了翻译的要求与原则，我将遵循您的指示进行翻译，以下是对原文的翻译:"
            profile_cot = "我完全理解了翻译的步骤与原则，我将遵循您的指示进行翻译，并深入思考和解释:"
        else:
            profile = "I have fully understood the translation requirements and principles. I will follow your instructions to perform the translation. Below is my translation of the original text:"
            profile_cot = "I have fully understood the steps and principles of translation. I will follow your instructions to perform the translation and provide in-depth thinking and explanations:"

        # 根据cot开关进行选择
        if config.translation_prompt_selection["last_selected_id"] == PromptBuilderEnum.COT:
            the_profile = profile_cot
        else:
            the_profile = profile

        return the_profile


    # 生成信息结构 - 通用
    def generate_prompt(
        config,
        source_text_dict: dict,
        previous_text_list: list[str],
        source_lang,
        rag_context: str = "",
        source_context_text_list: list[str] = None,
        consistency_context: dict | None = None,
        character_recall_previous_text_list: list[str] = None,
        character_recall_lookahead_text_list: list[str] = None,
        translation_memory_references: list[dict] | None = None,
    ) -> tuple[list[dict], str, list[str]]:
        # 储存指令
        messages = []
        # 储存额外日志
        extra_log = []

        # 基础系统提示词
        if config.translation_prompt_selection["last_selected_id"] in (PromptBuilderEnum.COMMON, PromptBuilderEnum.COT, PromptBuilderEnum.THINK):
            system = PromptBuilder.build_system(config, source_lang)
        else:
            custom_prompt = config.translation_prompt_selection["prompt_content"]
            system = PromptBuilder._replace_language_placeholders(custom_prompt, config, source_lang)

        # 如果有 RAG 上下文，注入到系统中
        if rag_context:
            if config.target_language in ("chinese_simplified", "chinese_traditional"):
                system += f"\n\n### 相关历史上下文（供参考）：\n{rag_context}\n"
            else:
                system += f"\n\n### Relevant Historical Context (for reference):\n{rag_context}\n"
            extra_log.append(f"RAG Context added:\n{rag_context}")

        translation_memory = PromptBuilder.build_translation_memory_prompt(config, translation_memory_references)
        if translation_memory:
            system += translation_memory
            extra_log.append(translation_memory)

        if getattr(config, "translation_consistency_enhancement", False):
            consistency_instruction = PromptBuilder.build_translation_consistency_instruction(config)
            if consistency_instruction:
                system += consistency_instruction
                extra_log.append(consistency_instruction)

            consistency_reference = PromptBuilder.build_translation_consistency_context(config, consistency_context)
            if consistency_reference:
                system += consistency_reference
                extra_log.append(consistency_reference)

        # 如果开启术语表
        if config.prompt_dictionary_switch == True:
            glossary = PromptBuilder.build_glossary_prompt(config, source_text_dict)
            if glossary != "":
                system += glossary
                extra_log.append(glossary)

        # 如果开启禁翻表
        if config.exclusion_list_switch == True:
            ntl = PromptBuilder.build_ntl_prompt(config, source_text_dict)
            if ntl != "":
                system += ntl
                extra_log.append(ntl)


        # 如果角色介绍开关打开
        if config.characterization_switch == True:
            characterization = PromptBuilder.build_characterization(
                config,
                source_text_dict,
                character_recall_previous_text_list,
                character_recall_lookahead_text_list,
            )
            if characterization != "":
                system += characterization
                extra_log.append(characterization)

        # 如果启用自定义世界观设定功能
        if config.world_building_switch == True:
            world_building = PromptBuilder.build_world_building(config)
            if world_building != "":
                system += world_building
                extra_log.append(world_building)

        # 如果启用自定义行文措辞要求功能
        if config.writing_style_switch == True:
            writing_style = PromptBuilder.build_writing_style(config)
            if writing_style != "":
                system += writing_style
                extra_log.append(writing_style)

        # 如果启用翻译风格示例功能
        if config.translation_example_switch == True:
            translation_example = PromptBuilder.build_translation_example(config)
            if translation_example != "":
                system += translation_example
                extra_log.append(translation_example)

        # 构建动态few-shot
        switch_A = config.few_shot_and_example_switch # 打开动态示例开关时
        switch_B = config.translation_prompt_selection["last_selected_id"] == PromptBuilderEnum.COMMON #仅在通用提示词
        if switch_A and switch_B:

            # 获取默认示例前置文本
            pre_prompt_example = PromptBuilder.build_userExamplePrefix(config)
            fol_prompt_example = PromptBuilder.build_modelExamplePrefix(config)

            # 获取具体动态示例内容
            original_exmaple, translation_example_content = PromptBuilder.build_translation_sample(config, source_text_dict, source_lang)
            if original_exmaple and translation_example_content:
                messages.append({
                    "role": "user",
                    "content": f"{pre_prompt_example}<textarea>\n{original_exmaple}\n</textarea>"
                })
                messages.append({
                    "role": "assistant",
                    "content": f"{fol_prompt_example}<textarea>\n{translation_example_content}\n</textarea>"
                })
                extra_log.append(f"原文示例已添加：\n{original_exmaple}")
                extra_log.append(f"译文示例已添加：\n{translation_example_content}")

        # 如果加上文，获取上文内容
        previous = ""
        if config.pre_line_counts and previous_text_list:
            previous = PromptBuilder.build_pre_text(config, previous_text_list)
            if previous != "":
                extra_log.append(f"###上文内容\n{"\n".join(previous_text_list)}")

        # 如果启用上下文增强，添加原文上下文
        source_context = ""
        if source_context_text_list:
            source_context = PromptBuilder.build_source_context(config, source_context_text_list)
            if source_context != "":
                extra_log.append(f"###原文上下文\n{"\n".join(source_context_text_list)}")

        # 构建待翻译文本
        source_text = PromptBuilder.build_source_text(config,source_text_dict)
        pre_prompt = PromptBuilder.build_userQueryPrefix(config) # 用户提问前置文本
        source_text_str = f"{previous}{source_context}\n{pre_prompt}<textarea>\n{source_text}\n</textarea>"

        # 构建用户信息
        messages.append(
            {
                "role": "user",
                "content": source_text_str,
            }
        )

        # 构建预输入回复信息
        switch_C = config.translation_prompt_selection["last_selected_id"] in (PromptBuilderEnum.COT, PromptBuilderEnum.COMMON)
        if switch_A and switch_C and not getattr(config, "translation_consistency_enhancement", False):
            fol_prompt = PromptBuilder.build_modelResponsePrefix(config)
            messages.append({"role": "assistant", "content": fol_prompt})


        return messages, system, extra_log
