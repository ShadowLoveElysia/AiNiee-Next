"""Pinned weight inventory shared by the host installer and release builder."""

from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Literal, get_args

_HF = (
    "https://hf-mirror.com/JustANormalTinkerer/hayai-ocr-v2.7-supernova-onnx/"
    "resolve/22f62c732573c18a5d8cc4c19fd6caab8e93178b/"
)
_PYPI = "https://files.pythonhosted.org/packages/"
_HAYAI_SHARED = (
    ("hayai_onnx_config.json", 193, "f864080a1a5e77fc904165ec8891b13200007c0b674b6d97e2c3937c3400d600"),
    ("tokenizer_config.json", 273, "9759e9764a4cd4474f6d877b63f39b5843fd270798f103f2fd4fc9b8923c3712"),
    ("tokenizer.json", 1247253, "f8a0a909c628a684fe463094614e236a8b1d3609e7770f77e7beafaf1056bf13"),
    ("pos_embedding.npy", 786560, "1f17badc2e3b79ce56ba095ea1b9b3cd1ed4edbeaffd03f9c230a5b4d803394f"),
)
_WEIGHTS = _HAYAI_SHARED + (
    ("hayai_decode_int8.onnx", 87780429, "912ac589f2e537295be6a57b84dce64950a2f67b2c92125b665aea9bf543a930"),
    (
        "hayai_prefill_int8.onnx",
        179811173,
        "a4c122a620742d55ecdf8d01dd5c658a91dd2be8e49472c68fb8cfdea81de65b",
    ),
)
_FP32_WEIGHTS = _HAYAI_SHARED + (
    ("hayai_decode.onnx", 248763795, "155d884515c202cd00ef3f6c83b705480c1f6e5f6c265d2324db021925689605"),
    ("hayai_prefill.onnx", 605592162, "ca8ddaa99e8107b4ea0ffe5670520ed8ba74f35d283d8d48ab06ea7052a55710"),
)
_WHEELS = (
    (
        "3a/53/8eb3e0d44f49317e09b4f657c85aaafad6a2c907358185109b5c8c212772/hayai_ocr-2.4.0-py3-none-any.whl",
        90673,
        "d7ca5bf8d2306500fa51ebcd7225b712b21e1d26b26b978d56cd1ad35ed23a32",
    ),
    (
        "0c/29/0348de65b8cc732daa3e33e67806420b2ae89bdce2b04af740289c5c6c8c/loguru-0.7.3-py3-none-any.whl",
        61595,
        "31a33c10c8e1e10422bfd431aeb5d351c7cf7fa671e3c4df004162264b28220c",
    ),
    (
        "e1/07/c6fe3ad3e685340704d314d765b7912993bcb8dc198f0e7a89382d37974b/win32_setctime-1.2.0-py3-none-any.whl",
        4083,
        "95d644c4e708aba81dc3704a116d8cbc974d70b3bdb8be1d150e36be6e9d1390",
    ),
    (
        "d1/d6/3965ed04c63042e047cb6a3e6ed1a63a35087b6a609aa3a15ed8ac56c221/colorama-0.4.6-py2.py3-none-any.whl",
        25335,
        "4f1d9991f5acc0ca119f9d443620b77f9d6b33703e51011c16baf57afb285fc6",
    ),
)


@dataclass(frozen=True)
class HayaiModel:
    precision: Literal["int8", "fp32"]
    files: tuple[tuple[str, int, str], ...]

    @property
    def version(self) -> str:
        return f"2.7-{self.precision}"


HAYAI_FP32 = "hayai-fp32"
HAYAI_MODELS = {
    "hayai": HayaiModel("int8", _WHEELS + _WEIGHTS),
    HAYAI_FP32: HayaiModel("fp32", _WHEELS + _FP32_WEIGHTS),
}


def hayai_url(name: str) -> str:
    return (_PYPI if name.endswith(".whl") else _HF) + name


@dataclass(frozen=True)
class Weight:
    repo: str
    revision: str
    name: str
    size: int
    sha256: str
    license: str
    download_url: str | None = None


PPOCR_V6 = "ppocr-v6-det"
WEIGHTS = {
    PPOCR_V6: Weight(
        "RapidAI/RapidOCR",
        "v3.10.0",
        "PP-OCRv6_det_medium.onnx",
        62119454,
        "92078b7355007ccfffcd4c8cd441a3afd4538904d06881b29a155e1e679907c2",
        "apache-2.0",
        "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv6/det/PP-OCRv6_det_medium.onnx",
    ),
    "koharu_layout_highres": Weight(
        "erdeneetemp/koharu-layout-highres-onnx",
        "a5818861f184f496c2e45063c9542ffb7abccd37",
        "model.onnx",
        174648069,
        "b2f8807dfd00adc82233f4456e79a32fdc32d658ddb2a7a0182c523c638e52ea",
        "apache-2.0",
    ),
    "ctd": Weight(
        "mayocream/comic-text-detector-onnx",
        "a5d67ec772adef819ef5b0e7aa701fcf4c8bf74a",
        "comic-text-detector.onnx",
        94669756,
        "1a86ace74961413cbd650002e7bb4dcec4980ffa21b2f19b86933372071d718f",
        "apache-2.0",
    ),
    "bubble-seg": Weight(
        "kitsumed/yolov8m_seg-speech-bubble",
        "72da69887f170d64734b14f3f0fc9e41762d01e0",
        "model_dynamic.onnx",
        108982949,
        "36c26bdefe150226acd9669772e9ff5a011fa0dd4622469b49d3d5e359f3251c",
        "gpl-3.0",
    ),
    "lama": Weight(
        "Carve/LaMa-ONNX",
        "c3c0c9e468934d62e79c329e35d82dd09ff8c444",
        "lama_fp32.onnx",
        208044816,
        "1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6",
        "apache-2.0",
    ),
}
Preset = Literal["light", "recommended", "quality", "highres"]
MINIMUM_EXTENSION = "0.10.0"
DEFAULT_PRESET: Preset = "recommended"
BUNDLES = {
    "light": (PPOCR_V6,),
    "recommended": ("ctd", "bubble-seg", "hayai", PPOCR_V6),
    "quality": ("ctd", "bubble-seg", "hayai", "lama", PPOCR_V6),
    "highres": ("koharu_layout_highres", "hayai", "lama", PPOCR_V6),
}
# Suggested total RAM and optional dedicated VRAM in GiB for serial page processing.
RESOURCES = {
    "light": (4, 0),
    "recommended": (8, 4),
    "quality": (12, 6),
    "highres": (24, 16),
}


def weight_url(weight: Weight) -> str:
    return weight.download_url or f"https://hf-mirror.com/{weight.repo}/resolve/{weight.revision}/{weight.name}"


def weight_metadata(weight: Weight) -> dict:
    metadata = asdict(weight)
    metadata.pop("download_url")
    return metadata


def model_environment(preset: Preset, device: str) -> dict[str, str]:
    if preset not in BUNDLES or device not in ("auto", "cpu", "cuda"):
        raise ValueError("Invalid manga preset or device")
    models = BUNDLES[preset]
    return {
        "AINIEE_MANGA_PRESET": preset,
        "AINIEE_MANGA_ENABLED_MODELS": ",".join(models),
        "AINIEE_MANGA_HIGHRES": "1" if "koharu_layout_highres" in models else "0",
        "AINIEE_MANGA_DEVICE": "cpu" if preset == "light" else device,
    }


CUDA_WHEELS = {
    "win32": (
        "39/fe/095e36b84acd7573de180cece6e5b45fc7403a8f4a015501fbc249769957/"
        "onnxruntime_gpu-1.21.0-cp312-cp312-win_amd64.whl",
        213081231,
        "cfa269be3f5b321d5923a2d3eca3487efdd30dfce95122fe25fea879009f35ea",
    ),
    "linux": (
        "ca/c1/4e469d129ad950fa9f2580347552128a72b2263443f365e3b5a036069afa/"
        "onnxruntime_gpu-1.21.0-cp312-cp312-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl",
        280811594,
        "3008c9bcd89060db5e9a9985eb940e456c41bb36493ac171c794b587ea4585ed",
    ),
}


def manifest():
    catalog = {
        "schema": 1,
        "minimum_extension": MINIMUM_EXTENSION,
        "runtime": "onnxruntime",
        "bundles": BUNDLES,
        "default_preset": DEFAULT_PRESET,
        "resources": {key: {"ram_gib": RESOURCES[key][0], "vram_gib": RESOURCES[key][1]} for key in get_args(Preset)},
        "cuda": CUDA_WHEELS,
        "models": {key: {**weight_metadata(weight), "url": weight_url(weight)} for key, weight in WEIGHTS.items()},
    }
    for key, model in HAYAI_MODELS.items():
        catalog[key] = {
            "revision": _HF,
            "license": "check-upstream",
            "files": [
                {"name": Path(n).name, "size": size, "sha256": sha, "url": hayai_url(n)}
                for n, size, sha in model.files
            ],
        }
    return catalog
