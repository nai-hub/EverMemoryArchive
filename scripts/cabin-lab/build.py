"""Build outside the worktree with Godot 4.8 and web_nothreads_release.zip."""
import argparse
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('godot', type=Path)
parser.add_argument('template', type=Path, help='Godot 4.8 single-threaded release template ZIP')
args = parser.parse_args()
engine = args.godot.resolve(strict=True)
template = args.template.resolve(strict=True)
version = subprocess.check_output([engine,'--version'],text=True).strip()
if not version.startswith('4.8.'):
    sys.exit('Expected Godot 4.8 for this web loader')
out = Path(tempfile.mkdtemp(prefix='ema-cabin-'))
print('Build directory', out, flush=True)
project = out/'game'
web = out/'web'
web.mkdir()
shutil.copytree(root/'game',project,ignore=shutil.ignore_patterns('.godot','*.import','*.uid'))
preset = project/'export_presets.cfg'
preset.write_text(preset.read_text().replace('custom_template/release=""', f'custom_template/release="{template.as_posix()}"'))
for flags in [['--import'],['--script','res://house.gd','--check-only'],['--export-release','Web',web/'house.html']]:
    subprocess.run([engine,'--headless','--path',project,*flags],cwd=out,check=True,timeout=120)
shutil.copyfile(root/'shell.html',web/'index.html')
subprocess.run([sys.executable,'-I',root/'pack.py',web,out/'cabin.html'],check=True)
print('Ready',out/'cabin.html')
