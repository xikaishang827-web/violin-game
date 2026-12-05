# 图片素材

## violin-hero.webp

- 原作：**Ginger Smock's violin**（Ginger Smock 使用的小提琴），史密森尼美国国家历史博物馆（National Museum of American History）藏品
- 来源：<https://commons.wikimedia.org/wiki/File:Ginger_Smock%27s_violin,_at_the_Smithsonian.jpg>
- 授权：**CC0 1.0 Universal（公共领域贡献）**
- 处理：`tools/prep_art.py` —— 白底抠图、去白边、顺时针旋转 90°、裁切透明边、缩放至 1800px 宽，输出带 alpha 的 WebP（约 153 KB）

原始 jpg 不随仓库保留：只保留处理后的成品，避免冗余体积。需要重新生成时：

```bash
pip install pillow numpy
python tools/fetch_art.py --query "violin" --count 8
python tools/prep_art.py --input assets/art/01-ginger-smock-s-violin-at-the-smithsonian.jpg \
    --output assets/art/violin-hero.webp --rotate 90
```
