# Strips attribution from PR bodies: the leading claude-projects-attribution comment and "Requested by" line, and the trailing tool-added footer, and issue/PR comments, PRs 540-605.
# Run locally (Regiurn, authenticated gh), never from a cloud session (the cloud re-adds it on write):
#   python strip-footer.py           preview only
#   python strip-footer.py apply     edit
# If gh login is not visible to Python, set GH_TOKEN first (this script tries `gh auth token` automatically).
import re,sys,json,subprocess,os
R="raisinbran/scrb"
if not os.environ.get("GH_TOKEN"):
    t=subprocess.run(["gh","auth","token"],capture_output=True,text=True)
    if t.returncode==0 and t.stdout.strip(): os.environ["GH_TOKEN"]=t.stdout.strip()
pat=re.compile(r'(?:\A|\n)[ \t]*(?:---[ \t]*\n+[ \t]*)?(?:_?🤖\s*)?_?Generated (?:by|with) \[?Claude Code\]?(?:\([^)]*\))?_?\s*(?:\n+\s*https://claude\.ai/code/session_\S+)?\s*$',re.I)
lead=re.compile(r'\A\s*(?:<!--\s*claude-projects-attribution:.*?-->\s*)?(?:_?Requested by\b[^\n]*·\s*\[project thread\]\([^)]*\)_?[ \t]*\n?)?\s*',re.I|re.S)
def clean(b):
    b=lead.sub("",b,count=1)
    b=re.sub(r'^[ \t]*<!--\s*claude-projects-attribution:.*?-->[ \t]*\n?','',b,flags=re.I|re.M)
    return pat.sub("",b).rstrip()
def gh(*a,inp=None):
    return subprocess.run(["gh","api",*a],capture_output=True,text=True,input=inp,encoding="utf-8")
def patch(url,field,body):
    r=gh("-X","PATCH",url,"--input","-",inp=json.dumps({field:body}))
    return r.returncode==0 or r.stderr[:100]
dry=not(len(sys.argv)>1 and sys.argv[1]=="apply")
for n in range(540,606):
    p=gh(f"repos/{R}/pulls/{n}")
    if p.returncode: continue
    j=json.loads(p.stdout)
    items=[(f"repos/{R}/pulls/{n}","body",j["body"] or "")]
    c=gh("--paginate",f"repos/{R}/issues/{n}/comments?per_page=100","--jq",".[] | {id,body} | tojson")
    if c.returncode==0:
        for line in c.stdout.splitlines():
            if line.strip():
                x=json.loads(line)
                items.append((f"repos/{R}/issues/comments/{x['id']}","body",x["body"] or ""))
    for u,f,b in items:
        nb=clean(b)
        if nb!=b.rstrip():
            print(n,u,"->",("dry" if dry else patch(u,f,nb)))
