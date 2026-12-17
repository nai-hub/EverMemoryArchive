"""Make a standalone still illustration from the official character page cutout."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageEnhance, ImageColor
from random import Random

folder = Path(__file__).parent
art = Image.open(folder / 'atri.png').convert('RGBA')
# Enlarge the face relative to the coat, preserving its outline and ribbons.
portrait = Image.new('RGBA', (128, 256))
for top, bottom, dest, end, scale in [(206,910,66,254,.267), (10,210,2,68,.337)]:
    cut = art.crop((166, top, 574, bottom))
    cut = cut.resize((round(cut.width*scale),end-dest), Image.Resampling.LANCZOS)
    portrait.alpha_composite(cut, ((128-cut.width)//2,dest))
mask = portrait.getchannel('A').point(lambda x: 255 if x>=109 else 0)
portrait = ImageEnhance.Color(portrait.convert('RGB')).enhance(1.35)
portrait = portrait.filter(ImageFilter.UnsharpMask(radius=1, percent=102, threshold=6))
pal = Image.new('P',(1,1))
colors='382e48 5e4454 80606a 957578 b88f87 d8afa0 ebc4ab f4d8ba ffefce fff5e7 fffff6 ecb1a1 ffceb7 ffe0c6 f38481 752743 a53149 d44259 f86267 ffbc74 244765 2e6586 4990ac 76c7d0 9cdfdf 8892ad a6b5cb c3d2e1 dce6ef eff3f6'.split()
pal.putpalette([v for c in colors for v in ImageColor.getrgb('#'+c)])
portrait=portrait.quantize(palette=pal,dither=Image.Dither.NONE).convert('RGBA')
portrait.putalpha(mask)
outline=Image.new('RGBA',portrait.size,'#56485f'); outline.putalpha(mask.filter(ImageFilter.MaxFilter(3)))
outline.alpha_composite(portrait)
# Bright catchlights, rosy lower iris and inked lashes at the final pixel scale.
d=ImageDraw.Draw(outline)
for x in (58,74):
    d.line((x-3,50,x+3,50),'#543247');d.rectangle((x-2,51,x+2,53),'#852d47')
    d.line((x-1,54,x+1,54),'#e65261');d.point((x+1,53),'#ffac74');d.point((x-1,51),'#fff6db')
outline.save(folder/'atri-pixel.png')
# Small sea postcard with a stepped sky, low cumulus and a glinting tide.
rng=Random(9)
card=Image.new('RGB',(210,280));d=ImageDraw.Draw(card)
for y,c in zip([0,36,78,106,132,152,164,171,190,215,247], '5599ca 6db2d9 88cce5 a8e4ec bbe8e9 e0f1e7 fff6d6 65bfd0 489fbd 317ea1 235b81'.split()):d.rectangle((0,y,209,279),'#'+c)
for x,y,w in [(10,105,44),(204,84,49),(32,148,27),(151,142,33),(25,57,12)]:
    for i in range(22):
        r=rng.randint(3,max(4,w//2));cx=x+rng.randint(-w,w);cy=y-r//2
        d.ellipse((cx-r,cy-r,cx+r,cy+r//2),'#fffbdf' if i<14 else '#eaf7ed');d.rectangle((cx-r,y-4,cx+r,y),'#eaf7ed')
for i in range(260):
    x,y=rng.randrange(210),rng.randrange(172,280);d.line((x,y,x+rng.randint(1,13),y),rng.choice(['#8adee1','#fef9cf','#58b8ca','#3895b1']))
for x,y in [(26,37),(38,32),(173,109)]:d.line([(x-4,y-1),(x-2,y-1),(x,y+1),(x+3,y-2),(x+4,y-2)],'#335574')
d.ellipse((50,251,161,268),'#22628a');d.ellipse((65,254,146,265),'#1a5078')
card.paste(outline,(41,9),outline)
for x,y in [(33,181),(178,170),(25,245),(143,239),(57,63),(168,115)]:
    d.line((x,y-4,x,y+4),'#fffce1');d.line((x-2,y,x+2,y),'#fffce1')
card.resize((840,1120),Image.Resampling.NEAREST).save(folder/'atri-postcard.png')
