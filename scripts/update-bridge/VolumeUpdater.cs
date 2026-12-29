// This Windows Forms bootstrap is a release asset verified by the existing Ed25519 updater.
// No arbitrary URLs, shell commands, archive paths or unsigned manifests are accepted.
using System;
using System.IO;
using System.IO.Compression;
using System.Diagnostics;
using System.Text;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Web.Script.Serialization;
public class Volume { public string name; public long bytes; public string sha256; }
public class Descriptor { public string version, archive, archiveSha, exe, exeSha; public long archiveBytes, exeBytes; public Volume[] parts; }
public class T8VolumeUpdater {
 static Descriptor meta;
 static string cache, input, profile;
 static long budget = -1;
 static Func<string,bool> confirm = msg=>false;
 static bool prepare;
 static volatile bool cancelled;
 static Action<string,int> report = (msg,p)=>{};
 static string Sha(string f) { using(var s=File.OpenRead(f))using(var h=SHA256.Create())return BitConverter.ToString(h.ComputeHash(s)).Replace("-","").ToLowerInvariant(); }
 static bool Matches(string f,long size,string digest){return File.Exists(f)&&new FileInfo(f).Length==size&&Sha(f)==digest;}
 static void Check(bool ok,string msg){if(!ok)throw new InvalidDataException(msg);}
 static void Stop(){if(cancelled)throw new OperationCanceledException("已取消；已验证的分卷会保留。");}
 static void CopyBounded(Stream src,Stream dest,long limit,Action<long> progress){
  var buf=new byte[131072];long total=0;int n;while((n=src.Read(buf,0,buf.Length))!=0){Stop();total+=n;Check(total<=limit,"文件超出清单大小");dest.Write(buf,0,n);if(progress!=null)progress(total);}Check(total==limit,"文件不完整");
 }
 static bool Allowed(Uri u){return u.Scheme=="https"&&u.IsDefaultPort&&String.IsNullOrEmpty(u.UserInfo)&&
  ((u.Host=="github.com"&&u.AbsolutePath.StartsWith("/T8mars/AI-Pose-Workbench-T8/releases/download/v"+meta.version+"/",StringComparison.Ordinal))||
  u.Host=="release-assets.githubusercontent.com"||u.Host=="objects.githubusercontent.com"||u.Host=="github-releases.githubusercontent.com");}
 static void Fetch(Volume v,string tmp,Action<long> prog){
  var u=new Uri("https://github.com/T8mars/AI-Pose-Workbench-T8/releases/download/v"+meta.version+"/"+v.name);
  for(int i=0;i<6;i++){
   Stop();Check(Allowed(u),"不受信任的发布地址");
   var req=(HttpWebRequest)WebRequest.Create(u);req.AllowAutoRedirect=false;req.UserAgent="T8-Pose-Workbench-Volume-Updater";req.Timeout=60000;req.ReadWriteTimeout=60000;
   using(var r=(HttpWebResponse)req.GetResponse()){
    int s=(int)r.StatusCode;if(new[]{301,302,303,307,308}.Contains(s)){Check(!String.IsNullOrEmpty(r.Headers["Location"]),"下载跳转没有目标");u=new Uri(u,r.Headers["Location"]);continue;}
    Check(s==200&&(r.ContentLength<0||r.ContentLength==v.bytes),"远程分卷大小不正确");
    using(var a=r.GetResponseStream())using(var b=new FileStream(tmp,FileMode.CreateNew,FileAccess.Write,FileShare.None))CopyBounded(a,b,v.bytes,prog);return;
   }
  }
  throw new IOException("下载跳转过多");
 }
 static string Arg(string a,string prefix){return a.Substring(prefix.Length);}
 static string Unique(string dir){return Path.Combine(dir,Guid.NewGuid().ToString("N")+".part");}
 static void NoReparse(string p){if(Directory.Exists(p)||File.Exists(p))Check((File.GetAttributes(p)&FileAttributes.ReparsePoint)==0,"更新目录包含重解析链接");}
 class Inventory {
  public bool ready;
  public int verified;
  public long remaining, scratch;
  public string[] paths;
 }
 static string Size(long bytes) {
  double n=bytes; string[] units={"B","KiB","MiB","GiB"};int u=0;
  while(n>=1024 && u<units.Length-1){u++;n/=1024;}
  return n.ToString("0.##",System.Globalization.CultureInfo.InvariantCulture)+" "+units[u];
 }
 // Verify actual sources first. No cleanup and no network requests during inspection.
 static Inventory Inspect(){
  NoReparse(cache);
  var exe=Path.Combine(cache,meta.exe);NoReparse(exe);
  if(Matches(exe,meta.exeBytes,meta.exeSha))return new Inventory{ready=true};
  Check(!File.Exists(exe),"目标已有不同内容的同名程序，不会覆盖。请换一个更新目录。");
  var plan=new Inventory{paths=new string[meta.parts.Length]};
  for(int i=0;i<meta.parts.Length;i++){
   Stop();var v=meta.parts[i];
   report("正在核对本机分卷 "+(i+1)+"/"+meta.parts.Length+"，尚未下载…",0);
   var candidate=Path.Combine(input??AppDomain.CurrentDomain.BaseDirectory,v.name);
   var source=File.Exists(candidate)?candidate:Path.Combine(cache,v.name);
   NoReparse(source);
   if(!File.Exists(source)){plan.remaining+=v.bytes;continue;}
   Check(Matches(source,v.bytes,v.sha256),"分卷 "+(i+1).ToString("000")+" 校验失败，请先移走此文件再试："+source);
   plan.verified++;plan.paths[i]=source;
  }
  plan.scratch=checked(plan.remaining+meta.archiveBytes+meta.exeBytes);
  return plan;
 }
 static string Work(){
  Directory.CreateDirectory(cache);NoReparse(cache);
  var exe=Path.Combine(cache,meta.exe);
  var guardPath=Path.Combine(cache,".update.lock");NoReparse(guardPath);
  using(var guard=new FileStream(guardPath,FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None)){
   var plan=Inspect();Stop();
   if(plan.ready)return exe;
   if(plan.remaining>0 && input!=null)
    throw new FileNotFoundException("缺少本地分卷："+meta.parts[Array.IndexOf(plan.paths,null)].name);
   var drive=Path.GetPathRoot(cache);
   if(!drive.StartsWith(@"\\"))Check(new DriveInfo(drive).AvailableFreeSpace>=plan.scratch,
    "更新盘可用空间不足，还需约 "+Size(plan.scratch)+"（含临时重组文件）。");
   var summary="已验证 "+plan.verified+"/"+meta.parts.Length+" 卷，仍需下载 "+Size(plan.remaining)+"。\n更新盘还需约 "+Size(plan.scratch)+"（含重组文件）。";
   if(plan.remaining>0){
    if(budget>=0)Check(plan.remaining<=budget,"可用分卷已改变，请重新检查后确认下载量。");
    else if(!confirm(summary+"\n下载校验后将启动新版。旧版保留。是否继续？"))throw new OperationCanceledException();
   }
   var items=new List<string>();long done=0;var arch=Unique(cache);
   var tempExe=Unique(cache);
   try{
    for(int i=0;i<meta.parts.Length;i++){
     Stop();var v=meta.parts[i];string spot=plan.paths[i];
     if(spot==null){
      spot=Path.Combine(cache,v.name);NoReparse(spot);
      Action<long> prog=n=>report("下载分卷 "+(i+1)+"/"+meta.parts.Length+" · 还需 "+Size(plan.remaining-done-n)+"\n已验证的分卷会保留，可稍后继续。",(int)((done+n)*90/plan.remaining));
      prog(0);var tmp=Unique(cache);
      try {
       Fetch(v,tmp,prog);Check(Matches(tmp,v.bytes,v.sha256),"分卷 SHA-256 不符："+v.name);
       Stop();File.Move(tmp,spot);done+=v.bytes;
      }catch(OperationCanceledException){throw;}
      catch(Exception e){throw new IOException("分卷 "+(i+1).ToString("000")+" 获取失败："+e.Message,e);}
      finally {if(File.Exists(tmp))File.Delete(tmp);}
     }
     items.Add(spot);
    }
    report("正在重组并校验整个主档案…",92);Stop();
    using(var z=new FileStream(arch,FileMode.CreateNew,FileAccess.Write,FileShare.None))
     for(int i=0;i<items.Count;i++)using(var part=File.OpenRead(items[i]))CopyBounded(part,z,meta.parts[i].bytes,null);
    Check(Matches(arch,meta.archiveBytes,meta.archiveSha),"主档案 SHA-256 不符");
    report("正在提取并核验 Windows 便携程序…",96);Stop();
    using(var z=ZipFile.OpenRead(arch)){
     var entries=z.Entries.Where(e=>e.FullName==meta.exe).ToArray();
     Check(entries.Length==1&&entries[0].Length==meta.exeBytes,"主档案缺少正确的便携程序");
     using(var a=entries[0].Open())using(var b=new FileStream(tempExe,FileMode.CreateNew,FileAccess.Write,FileShare.None))CopyBounded(a,b,meta.exeBytes,null);
    }
    Check(Matches(tempExe,meta.exeBytes,meta.exeSha),"程序 SHA-256 不符");Stop();File.Move(tempExe,exe);report("新版已验证",100);
    return exe;
   }finally{if(File.Exists(arch))File.Delete(arch);if(File.Exists(tempExe))File.Delete(tempExe);}
  }
 }
 static int Finish(string exe){Check(Matches(exe,meta.exeBytes,meta.exeSha),"启动前程序校验失败");
  if(!prepare){var pi=new ProcessStartInfo(exe);pi.UseShellExecute=false;pi.WorkingDirectory=Path.GetDirectoryName(exe);
    if(profile!=null)pi.Arguments="\"--user-data-dir="+profile.TrimEnd('\\')+"\"";Process.Start(pi);}
  return 0;
 }
 [STAThread] public static int Main(string[] args){
  bool inspect=args.Contains("--inspect-only"),quiet=args.Contains("--prepare-only")||inspect;int code=1;
  try{
   using(var stream=typeof(T8VolumeUpdater).Assembly.GetManifestResourceStream("t8.descriptor"))
   using(var reader=new StreamReader(stream,Encoding.UTF8))meta=new JavaScriptSerializer().Deserialize<Descriptor>(reader.ReadToEnd());
   prepare=quiet||args.Contains("--stage-only");
   foreach(var a in args) {
    if(a.StartsWith("--max-download=")){budget=Int64.Parse(Arg(a,"--max-download="));Check(budget>=0,"下载量无效");}
    if(a.StartsWith("--parts-dir="))input=Path.GetFullPath(Arg(a,"--parts-dir="));
    if(a.StartsWith("--cache-dir="))cache=Path.GetFullPath(Arg(a,"--cache-dir="));
    if(a.StartsWith("--user-data-dir=")){var p=Arg(a,"--user-data-dir=");if(Path.IsPathRooted(p)&&!p.Contains("\""))profile=Path.GetFullPath(p);}
   }
   if(cache==null)cache=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"T8-Pose-Workbench","verified-releases","v"+meta.version);
   ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
   if(inspect){
    var p=Inspect(); Console.WriteLine(new JavaScriptSerializer().Serialize(new {p.ready,p.verified,p.remaining,p.scratch}));
    return 0;
   }
   if(quiet){var exe=Work();return Finish(exe);}
   Application.EnableVisualStyles();using(var f=new Form()){f.Text="T8 工作台 · 分卷自动更新 v"+meta.version;f.Width=560;f.Height=166;f.StartPosition=FormStartPosition.CenterScreen;
    var label=new Label{Left=16,Top=14,Width=505,Height=39,Text="正在检查分卷（共 "+Size(meta.archiveBytes)+"）。旧版会保留。"};
    var bar=new ProgressBar{Left=16,Top=57,Width=505,Height=18};var cancel=new Button{Left=435,Top=86,Width=86,Text="取消"};
    f.Controls.AddRange(new Control[]{label,bar,cancel});bool complete=false;
    cancel.Click+=(s,e)=>{cancelled=true;cancel.Enabled=false;label.Text="正在取消，请稍候…";};
    f.FormClosing+=(s,e)=>{if(!complete){e.Cancel=true;cancelled=true;cancel.Enabled=false;}};
    confirm=msg=>(bool)f.Invoke(new Func<bool>(()=>!cancelled && MessageBox.Show(f,msg,"确认更新量",MessageBoxButtons.YesNo,MessageBoxIcon.Information,MessageBoxDefaultButton.Button2)==DialogResult.Yes));
    int last=-1;string text="";report=(msg,p)=>{if((msg==text||p>0&&p<=90)&&p==last)return;text=msg;last=p;f.BeginInvoke(new Action(()=>{label.Text=msg;bar.Value=p;}));};
    f.Shown+=async(s,e)=>{try{var exe=await Task.Run(()=>Work());Stop();code=Finish(exe);}catch(OperationCanceledException){code=2;}catch(Exception err){
      if(cancelled)code=2;else MessageBox.Show(f,err.Message+"\n旧程序未覆盖。可重新运行此下载器续传，或下载完整 ZIP。","未启用新版");}
      finally{complete=true;f.Close();}};Application.Run(f);}
  }catch(Exception x){if(!quiet)MessageBox.Show(x.Message,"更新失败");else Console.Error.WriteLine(x.Message);}
  return code;
 }
}
