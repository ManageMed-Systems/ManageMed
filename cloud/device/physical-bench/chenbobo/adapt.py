"""Create a second ChenBobo sketch with an opt-in, Wi-Fi-only bench mode."""

import argparse
from pathlib import Path


def insert_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError(f"Unsupported ChenBobo source at {old!r}")
    return text.replace(old, new, 1)


def adapt(source):
    source = insert_once(
        source, "void setup() {",
        '#if __has_include("bench_config.h")\n#include "ChenBoboCloud.h"\n#endif\n\nvoid setup() {',
    )
    source = insert_once(
        source, '             "（演示备用：按 MID 键直接模拟刷卡）");\n}',
        '             "（演示备用：按 MID 键直接模拟刷卡）");\n'
        '#if MM_USE_WIFI\n  setupBenchCloud();\n#endif\n}',
    )
    return insert_once(
        source, "void loop() {",
        "void loop() {\n#if MM_USE_WIFI\n  loopBenchCloud();\n  return;\n#endif",
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("original", type=Path)
    parser.add_argument("output", type=Path, help="Path to a separate .ino in a matching Arduino sketch folder")
    args = parser.parse_args()
    if args.original.resolve() == args.output.resolve():
        parser.error("Choose a separate sketch folder to preserve the original.")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    root = Path(__file__).parent
    args.output.write_text(adapt(args.original.read_text(encoding="utf-8-sig")), encoding="utf-8")
    for name, template in (("ChenBoboCloud.h","ChenBoboCloud.h"), ("bench_config.example.h","../ManageMed-USB-Bench/bench_config.example.h")):
        (args.output.parent / name).write_bytes((root / template).read_bytes())


if __name__ == "__main__":
    main()
