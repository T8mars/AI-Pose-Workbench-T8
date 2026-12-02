from pathlib import Path
import hashlib,shutil,subprocess,zipfile,json,tempfile,os
import argparse
args=argparse.ArgumentParser(description='Build a complete offline Windows main archive and interchangeable split volumes. The original body pack is required.')
args.add_argument('--model-source',type=Path,required=True,help='Directory containing the pinned original body, morph runtime and upstream notices')
args.add_argument('--out',type=Path,required=True,help='New output directory; existing releases are not overwritten')
args.add_argument('--seven-zip',default=shutil.which('7z') or shutil.which('7zz') or r'C:\Program Files\7-Zip\7z.exe')
args.add_argument('--volume-mib',type=int,default=128)
a=args.parse_args()
if not 1<=a.volume_mib<=2048:args.error('volume size must be 1..2048 MiB')
p=Path(__file__).resolve().parents[1]
version=json.loads((p/'package.json').read_text('utf8'))['version']
out=a.out.resolve()
if out.exists():args.error('--out must be a new directory')
src=a.model_source.resolve(strict=True)
exe=p/'release'/('AI-Pose-Workbench-T8-'+version+'-win-x64.exe')
if not exe.is_file():args.error('missing current version Windows portable')
out.mkdir(parents=True);vol=out/'分卷';vol.mkdir();d=out
name='T8-Pose-Workbench-'+version+'-win-x64'
def sha_file(p):
 with open(p,'rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
files={exe.name:exe,**{'model-source/'+n:src/n for n in ['pose_studio_makehuman.v2.bin','pose_studio_makehuman.v2.CC0-1.0.md','pose_studio_makehuman.v2.LICENSE.md','vnccs_pose_morph_runtime.mjs','THREE-LICENSE','LICENSE']},'model-source/bake-default-human.mjs':p/'scripts/bake-default-human.mjs','model-source/default-human.json':p/'public/assets/pose3d/default-human.json','model-source/NOTICE.json':p/'public/assets/pose3d/licenses.json','使用说明.txt':p/'docs'/'3D摆姿-主档案使用说明.txt'}
assert set(files)=={exe.name,'model-source/pose_studio_makehuman.v2.bin','model-source/pose_studio_makehuman.v2.CC0-1.0.md','model-source/pose_studio_makehuman.v2.LICENSE.md','model-source/vnccs_pose_morph_runtime.mjs','model-source/bake-default-human.mjs','model-source/default-human.json','model-source/NOTICE.json','model-source/THREE-LICENSE','model-source/LICENSE','使用说明.txt'}
manifest={n:{'bytes':f.stat().st_size,'sha256':sha_file(f)} for n,f in files.items()}
if manifest['model-source/pose_studio_makehuman.v2.bin']['sha256']!='b93d95b0d74f9afcc039540a81b72b5c1ffaf59fd704f556ca2be8e8da415eaa':raise ValueError('Wrong upstream model: refusing incomplete/inconsistent distribution')
pkg=out/(name+'.zip')
with zipfile.ZipFile(pkg,'w',allowZip64=True) as z:
 for n,f in files.items():z.write(f,n,compress_type=zipfile.ZIP_STORED if n.endswith('.exe') else zipfile.ZIP_DEFLATED,compresslevel=5)
 z.writestr('CONTENTS-SHA256.json',json.dumps(manifest,ensure_ascii=False,indent=2))
seven=a.seven_zip
def seven_run(*a,ok=True):
 r=subprocess.run([seven,*map(str,a)],capture_output=True)
 if (r.returncode==0)!=ok:raise RuntimeError((a,r.returncode,r.stdout[-300:],r.stderr[-300:]))
 return r.returncode
seven_run('t',pkg)
paths=[]
with open(pkg,'rb') as f:
 while data:=f.read(a.volume_mib*1024*1024):
  path=vol/(pkg.name+'.%03d'%(len(paths)+1));path.write_bytes(data);paths.append(path)
assert paths
seven_run('t',paths[0])
with tempfile.TemporaryDirectory(dir=d,prefix='extract-main-') as tmp:
 temp=Path(tmp)
 seven_run('x','-y','-o'+str(temp),paths[0])
 for n,v in manifest.items():assert sha_file(temp/n)==v['sha256'],n
 # Deliberately omit the final volume *only in an independent test directory*.
 with tempfile.TemporaryDirectory(dir=d,prefix='missing-volume-') as bad:
  bad=Path(bad)
  for path in paths[:-1]:os.link(path,bad/path.name)
  missing_rc=seven_run('t',bad/paths[0].name,ok=False) if len(paths)>1 else None
 concat=hashlib.sha256()
 for path in paths:
  with open(path,'rb') as f:
   while c:=f.read(1024*1024):concat.update(c)
 assert concat.hexdigest()==sha_file(pkg)
receipt={'main':str(pkg),'bytes':pkg.stat().st_size,'sha256':sha_file(pkg),'verifiedFiles':len(manifest),'volumeSet':[{'name':p.name,'bytes':p.stat().st_size,'sha256':sha_file(p)} for p in paths],'concatenationByteIdentical':True,'missingLastVolumeExit':missing_rc,'fullModelSha':manifest['model-source/pose_studio_makehuman.v2.bin']['sha256'],'portableSha':manifest[exe.name]['sha256'],'portableBytes':exe.stat().st_size,'published':False}
(out/'SHA256.json').write_text(json.dumps(receipt,ensure_ascii=False,indent=2),'utf8');print(json.dumps(receipt,ensure_ascii=False))
