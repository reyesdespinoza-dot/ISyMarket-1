import subprocess, sys, re, os
W=sys.argv[1]
M=[("cancel re-check after await removed (SB3 fix)","src/icp/provider.ts",'if (!TERMINAL.includes(j.state)) await this.transition(j, "CANCELLED"); // runNext may have won the race','await this.transition(j, "CANCELLED");',"tests/icp_sb3_vm.test.ts","ICP_SB3","buyer cancel"),
   ("tick re-check after await removed (SB3 fix)","src/icp/provider.ts",'if (!TERMINAL.includes(j.state)) await this.transition(j, "EXPIRED");','await this.transition(j, "EXPIRED");',"tests/icp_sb3_vm.test.ts","ICP_SB3","guest stuck after INFER"),
   ("personality: unknown accepted","src/icp/qemu_backend.ts",'if (this.o.personality !== undefined && !PERSONALITIES.includes(this.o.personality)) throw new Error("personality");','',"tests/icp_sb4_personality.test.ts","ICP_SB4","unknown personality")]
for name,f,a,b,t,flag,flt in M:
    p=os.path.join(W,f); src=open(p).read(); assert src.count(a)==1
    open(p,"w").write(src.replace(a,b))
    env=dict(os.environ,PEY_MODE="fixture"); env[flag]="1"
    r=subprocess.run(["bun","test",t,"-t",flt],cwd=W,env=env,capture_output=True,text=True,timeout=300)
    open(p,"w").write(src)
    out=r.stdout+r.stderr
    nf=re.search(r"(\d+) fail",out); np_=re.search(r"(\d+) pass",out)
    print(f"{'DETECTED' if r.returncode!=0 else 'SURVIVED'} {name} [{t} -t '{flt}']: rc={r.returncode} pass={np_.group(1) if np_ else '?'} fail={nf.group(1) if nf else '?'}")
    for l in out.splitlines():
        if "(fail)" in l or "error:" in l.lower(): print("   ", l.strip()[:200])
