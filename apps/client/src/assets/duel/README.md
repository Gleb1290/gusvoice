# Игровая рубка · 2026-12-13

Панорама `harbour.webp` (1536 × 512) и компас с картой `compass.webp` (432 × 288, альфа) — оригинальные иллюстрации для GusVoice, созданные через imagegen по стилю нашей `cabin.webp`. Перекодированы FFmpeg в WebP. Отдельно нарисованы векторные парусник, роза ветров и фонарь.

Маска `panes.svg` повторяет контуры стёкол в системе координат `cabin.webp` (1774 × 887). Менять размеры слоя с маской и слоя с рамами нужно вместе. Внутри маски движется только вид за окном. Фонари для портретной раскладки, компас и рисунок на сукне привязаны к игровой области.

## Pirate dice · 2026-11-01

`pirate-die-face.webp` — текстура граней, созданная встроенным **imagegen**. Исходный PNG сохранён в
`generated_images` Codex; в продукте — WebP 256×256 (15794 байт), подготовленный FFmpeg без изменения композиции.
`pirate-skull.svg` — векторная метка единицы. Остальные точки, куб из шести граней и анимация — CSS/React.

Prompt:

> Use case: stylized-concept. Asset type: production game texture for the square faces of CSS 3D pirate dice,
> GusVoice cartoon pirate game. Generate ONE perfectly square full-bleed face texture, front orthographic flat view,
> no perspective, no visible other sides. Beautiful aged warm ivory bone with subtle tactile grain, restrained
> scratches and warm edge patina. Narrow antique brass bevel/frame just inside all four edges, very small elegant
> engraved corner curls, muted warm gold. CENTRAL 70% of the face is clean light ivory so software can overlay dark
> dice pips. No pips, no numbers, no letters, no skull in this texture, no objects, no drop shadow outside edges,
> no margins, no checkerboard, no background scene. Premium readable tabletop game art, softly hand-painted 3D
> material, a pirate's treasured bone die, detailed but clean at 56px. Symmetric square edge-to-edge UV texture.
> Output image square.
