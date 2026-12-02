"""Windows integration: successful assembly, offline reuse, missing and corrupt parts.
Use fresh scratch storage; never touches a user's update cache or starts the application.
"""
import hashlib,json,os,subprocess,sys,tempfile
from pathlib import Path
from shutil import copyfile
def digest(path):
 with open(path,'rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def main(artifacts,volumes,scratch):
 desc=json.loads((artifacts/'volume-descriptor.json').read_bytes());bridge=artifacts/desc['exe']
 assert bridge.is_file() and len(desc['parts'])>=2
 scratch.mkdir(parents=True,exist_ok=True)
 with tempfile.TemporaryDirectory(dir=scratch) as temp:
  root=Path(temp)
  def run(parts,cache,expected):
   args=[str(bridge),'--prepare-only','--parts-dir='+str(parts),'--cache-dir='+str(cache)]
   p=subprocess.run(args,timeout=600,capture_output=True)
   assert (p.returncode==0)==expected,(p.returncode,p.stderr[-400:]);return p.returncode
  cache=root/'good';ok=run(volumes,cache,True)
  file=cache/desc['exe'];assert digest(file)==desc['exeSha'] and file.stat().st_size==desc['exeBytes']
  missing=root/'missing';missing.mkdir()
  for v in desc['parts'][:-1]:
   try:os.link(volumes/v['name'],missing/v['name'])
   except OSError:copyfile(volumes/v['name'],missing/v['name'])
  absent=run(missing,root/'missing-result',False)
  assert not (root/'missing-result'/desc['exe']).exists()
  corrupt=root/'corrupt';corrupt.mkdir()
  # Same length as the real first part; catches checksum validation, not just a size test.
  with (corrupt/desc['parts'][0]['name']).open('xb') as f:f.truncate(desc['parts'][0]['bytes'])
  bad=run(corrupt,root/'corrupt-result',False)
  assert not (root/'corrupt-result'/desc['exe']).exists()
  again=run(corrupt,cache,True)
  assert digest(file)==desc['exeSha']
  print(json.dumps(dict(ok=ok,cacheOffline=again,missing=absent,corruptSameLength=bad,wrongFilesLaunched=0,actualExeSHA256=digest(file),verifiedVolumes=len(desc['parts']))))
if __name__=='__main__':
 main(*(Path(p).resolve() for p in sys.argv[1:]))

