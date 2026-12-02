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
 static string cache, input, profile, localArchive;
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
 static string Work(){
  Directory.CreateDirectory(cache);NoReparse(cache);
  var exe=Path.Combine(cache,meta.exe);NoReparse(exe);
  using(var guard=new FileStream(Path.Combine(cache,".update.lock"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None)){
   if(Matches(exe,meta.exeBytes,meta.exeSha))return exe;
   Check(!File.Exists(exe),"目标已有不同内容的同名程序，不会覆盖。请换一个更新目录。");
   var items=new List<string>();long done=0;var arch=Unique(cache);
   var tempExe=Unique(cache);
   try{
    for(int i=0;i<meta.parts.Length;i++){
     Stop();var v=meta.parts[i]; var spot=Path.Combine(cache,v.name);NoReparse(spot);
     string candidate=Path.Combine(input??AppDomain.CurrentDomain.BaseDirectory,v.name);
     Action<long> prog=n=>report("分卷 "+(i+1)+"/"+meta.parts.Length+" · "+v.name,(int)((done+n)*90/meta.archiveBytes));
     prog(0);
     if(File.Exists(candidate)){Check(Matches(candidate,v.bytes,v.sha256),"本地分卷缺损："+v.name);spot=candidate;}
     else if(!Matches(spot,v.bytes,v.sha256)){
      if(input!=null)throw new FileNotFoundException("缺少本地分卷："+v.name);
      Check(!File.Exists(spot),"缓存分卷已损坏："+spot+"。请移走该文件再重试。");var tmp=Unique(cache);
      try {Fetch(v,tmp,prog);Check(Matches(tmp,v.bytes,v.sha256),"分卷 SHA-256 不符："+v.name);File.Move(tmp,spot);}
      finally {if(File.Exists(tmp))File.Delete(tmp);}
     }
     items.Add(spot);done+=v.bytes;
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
  bool quiet=args.Contains("--prepare-only");int code=1;
  try{
   using(var stream=typeof(T8VolumeUpdater).Assembly.GetManifestResourceStream("t8.descriptor"))
   using(var reader=new StreamReader(stream,Encoding.UTF8))meta=new JavaScriptSerializer().Deserialize<Descriptor>(reader.ReadToEnd());
   prepare=quiet;
   foreach(var a in args) {
    if(a.StartsWith("--parts-dir="))input=Path.GetFullPath(Arg(a,"--parts-dir="));
    if(a.StartsWith("--cache-dir="))cache=Path.GetFullPath(Arg(a,"--cache-dir="));
    if(a.StartsWith("--user-data-dir=")){var p=Arg(a,"--user-data-dir=");if(Path.IsPathRooted(p)&&!p.Contains("\""))profile=Path.GetFullPath(p);}
   }
   if(cache==null)cache=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"T8-Pose-Workbench","verified-releases","v"+meta.version);
   ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
   if(quiet){var exe=Work();return Finish(exe);}
   Application.EnableVisualStyles();using(var f=new Form()){f.Text="T8 工作台 · 分卷自动更新 v"+meta.version;f.Width=560;f.Height=166;f.StartPosition=FormStartPosition.CenterScreen;
    var label=new Label{Left=16,Top=14,Width=505,Height=39,Text="准备校验分卷（约 "+(meta.archiveBytes/1048576)+" MiB）。已安装的旧程序会保留。"};
    var bar=new ProgressBar{Left=16,Top=57,Width=505,Height=18};var cancel=new Button{Left=435,Top=86,Width=86,Text="取消"};
    f.Controls.AddRange(new Control[]{label,bar,cancel});bool complete=false;
    cancel.Click+=(s,e)=>{cancelled=true;cancel.Enabled=false;label.Text="正在取消，请稍候…";};
    f.FormClosing+=(s,e)=>{if(!complete){e.Cancel=true;cancelled=true;cancel.Enabled=false;}};
    int last=-1;string text="";report=(msg,p)=>{if(msg==text&&p==last)return;text=msg;last=p;f.BeginInvoke(new Action(()=>{label.Text=msg;bar.Value=p;}));};
    f.Shown+=async(s,e)=>{try{var exe=await Task.Run(()=>Work());Stop();code=Finish(exe);}catch(Exception err){
      if(!cancelled)MessageBox.Show(f,err.Message+"\n旧程序未覆盖。可重新运行此下载器续传，或下载完整 ZIP。","未启用新版");}
      finally{complete=true;f.Close();}};Application.Run(f);}
  }catch(Exception x){if(!quiet)MessageBox.Show(x.Message,"更新失败");else Console.Error.WriteLine(x.Message);}
  return code;
 }
}
