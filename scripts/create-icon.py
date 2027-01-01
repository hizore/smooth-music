from PIL import Image, ImageDraw
from pathlib import Path

size = 1024
image = Image.new('RGBA', (size, size), (0, 0, 0, 0))
draw = ImageDraw.Draw(image)
draw.rounded_rectangle((32, 32, 992, 992), radius=246, fill='#151b28', outline='#3b4558', width=16)
color = '#c6b2e3'
bars = [(258, 424, 766, 600), (384, 288, 730, 640), (510, 200, 692, 680), (636, 320, 734, 600), (762, 416, 772, 600)]
for x, y, bottom, width in bars:
    draw.rounded_rectangle((x, y, x + 54, bottom), radius=27, fill=color)
output = Path(__file__).resolve().parent.parent / 'public' / 'icon.ico'
image.save(output, format='ICO', sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
image.resize((256, 256), Image.Resampling.LANCZOS).save(output.with_suffix('.png'))
print(output)
