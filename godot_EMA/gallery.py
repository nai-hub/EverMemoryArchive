"""Build a standalone contact sheet and a portable, engine-agnostic asset pack."""
from pathlib import Path
from PIL import Image
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import base64
import hashlib
import json

ROOT = Path(__file__).resolve().parent
GAME = ROOT/'game'
rooms = json.loads((GAME/'rooms.json').read_text())
names = dict(zip('bed book chair chime counter desk desk_lamp desk_lamp_on floor_lamp floor_lamp_on journal piano plant plate sofa table tea telescope whale'.split(),
                 '星海床铺 短篇集 藤椅 玻璃风铃 厨房水槽 写字桌 折叠台灯 台灯亮起 落地灯 落地灯亮起 牛皮纸手账 旧钢琴 窗台盆栽 点心盘 湖绿沙发 木餐台 茶壶与茶杯 望远镜 鲸鱼玩偶'.split()))
names.update(dict(zip('clock curtain flowers frame glow guest oak pantry pergola print rug sea_day sea_dusk sea_night shadow shelf swing tree wall'.split(),
                      '挂钟 窗帘 花槽 屋梁与窗框 暖光 原创居民·澄夏 木地板 调料架 阳台棚架 帆船挂画 编织地毯 晴日海景 黄昏海景 夜间海景 柔影 木书架 秋千 盆栽树 窗洞墙纸'.split())))
assets = {}
files = {'rooms.json': (GAME/'rooms.json').read_bytes()}
cards = []
axon = json.loads((GAME/'art/axon/index.json').read_text())
files['art/axon/index.json'] = (GAME/'art/axon/index.json').read_bytes()
for key in axon:
    names['axon_'+key] = '斜俯 · '+('小茶几' if key=='coffee' else '橙树' if key=='tree' else names[key])
scene_names = {
    'bay':'海湾夜色','terrace':'花园远海','walls_living':'客厅落地窗','walls_bedroom':'卧室海景窗','walls_kitchen':'厨房与铜锅',
    'oak':'橡木拼板','deck':'阳台甲板','tile':'陶瓷花砖','compass':'罗盘地毯','whale':'鲸鱼地毯','kilim':'餐厅方毯',
    'chair':'书桌椅','seat_back':'椅背遮挡层','bench':'琴凳','nightstand':'床头柜','hydrangea':'绣球花','trunks':'旧旅行箱',
    'fern':'垂吊绿植','resident':'澄夏高清动作','falloff':'柔光','occlusion':'软阴影',
    'sun_living':'客厅窗光','sun_bedroom':'卧室窗光','sun_kitchen':'厨房窗光'}
names.update({'scene_'+k:v for k,v in scene_names.items()})
study=json.loads((GAME/'art/study/index.json').read_text())
files['art/study/index.json']=(GAME/'art/study/index.json').read_bytes()
for key,title in {'reader':'澄夏·书桌动作','pages':'短篇集·书页','seat':'书桌座面','back':'书桌椅背','desktop':'书桌桌面','apron':'书桌前沿'}.items():
    names['study_'+key]=title
for category in ['props','env','axon','scene','study']:
    for p in sorted((GAME/'art'/category).glob('*.png')):
        key = (category+'_' if category in ('axon','scene','study') else '')+p.stem
        data = p.read_bytes()
        with Image.open(p) as image:
            assert image.mode == 'RGBA' and image.getbbox()
            w,h = image.size
        rel = p.relative_to(GAME).as_posix()
        files[rel] = data
        anchor = [0,0] if w == 480 else [w//2,h]
        entry = {'name': names[key], 'path':rel, 'size':[w,h], 'pivot':anchor,
                 'sha256':hashlib.sha256(data).hexdigest()}
        if category == 'study':
            entry.update(study[p.stem])
        if category == 'axon':
            entry.update(axon[p.stem])
        if category == 'scene':
            entry.update(pivot=[0,0],texelsPerUnit=2)
        if key == 'scene_resident':
            entry.update(pivot=[64,154],cell=[128,160],frames=assets['guest']['frames'])
        if key == 'guest':
            entry.update(pivot=[32,77],cell=[64,80],frames=['idle','blink','walk_a','walk_b','breathe','sit','read','tea','sleep','page','smile','play'])
        assets[key] = entry
        uri = base64.b64encode(data).decode('ascii')
        cards.append(f'<a download="{key}.png" href="data:image/png;base64,{uri}"><span><img alt="{names[key]}" width="{w*3}" src="data:image/png;base64,{uri}"></span><strong>{names[key]}　↓</strong><small>{key} · {w} × {h}</small></a>')
assert set(names) == set(assets)
for room in rooms.values():
    for s in room['sprites']:
        assert s[0] in assets
manifest = {'version':2,'viewport':[960,616],'logicalViewport':[480,308],'frontOffset':[0,19],'axonOffset':[0,37],'coordinates':'top-left; x right, y down; pivot is a local pixel offset',
            'roomSprite':['asset','x','y','optional interaction label','approachX','approachY','optional EMA object id'], 'assets':assets}
files['assets.json']=(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n').encode()
(ROOT/'assets.json').write_bytes(files['assets.json'])
files['README.txt']='''海玻璃小屋 · 像素资产 / 960 × 616
assets.json 中 pivot 是贴图局部像素坐标。逻辑坐标下绘图时，先将图片尺寸和 pivot 除以 texelsPerUnit（默认 1），再减去锚点。guest 以单帧为单位，整条图集为 12 帧。推荐 nearest、关闭 mipmap、整数倍缩放。rooms.json 为演示布局，活动对象用 room ID 与 asset ID 联合寻址。斜俯家具由 Penguin 生图后单独裁切校准。scene_ 资源是可独立替换的环境层与内置人物。axon_ 前缀素材的 footprint 两边各 18 单位为一格，surface、seat 是像素高度。无人物资料或游戏存档。\n'''.encode()
with ZipFile(ROOT/'art.zip','w') as z:
    for file,data in files.items():
        z.writestr(ZipInfo(file),data,compress_type=ZIP_DEFLATED)
(ROOT/'art.html').write_text('''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>小屋素材册</title>
<style>body{margin:auto;padding:4vw;background:#faf3df;color:#214c4d;max-width:1230px;font:16px/1.6 system-ui}h1{margin:0}p{margin:6px 0 26px}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(212px,100%),1fr));gap:18px}a{color:inherit;text-decoration:none}a:hover{color:#ac4935}small{display:block}span{display:grid;place-items:center;border-radius:12px;box-shadow:inset 0 0 0 2px #4f746435;background:repeating-conic-gradient(#ede8d6 0% 25%,#f8f4e8 0% 50%) 50% / 18px 18px;height:160px;margin-bottom:7px}img{image-rendering:pixelated;max-width:94%;max-height:150px;object-fit:contain}</style>
<h1>海玻璃 · 小屋素材册</h1><p>斜俯家具与正面素材均可独立下载，点击任意一张保存原尺寸 PNG。最后一行小字是资源名与像素尺寸。</p><main>'''+''.join(cards)+'</main></html>')
