import importlib.util,os,sys,json,glob
spec=importlib.util.spec_from_file_location("sd",os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..","eval","score_der.py"));sd=importlib.util.module_from_spec(spec);spec.loader.exec_module(sd)
ref_dir,hyp_dir=sys.argv[1:3];out={}
for hp in sorted(glob.glob(hyp_dir+'/m*.txt')):
    mid=os.path.basename(hp)[:-4]
    ref=sd.load_hypothesis(f'{ref_dir}/{mid}.txt');hyp=sd.load_hypothesis(hp)
    n=int(max(e for _,e,_ in ref+hyp)/sd.FRAME)+1
    rf,hf=sd.to_frames(ref,n),sd.to_frames(hyp,n)
    ov={};hs={}
    for i in range(n):
        if len(rf[i])==1 and len(hf[i])==1:
            r=next(iter(rf[i]));h=next(iter(hf[i]));ov[(r,h)]=ov.get((r,h),0)+1;hs[h]=hs.get(h,0)+1
    m={}
    for h,tot in hs.items():
        best=max(((v,r) for (r,hh),v in ov.items() if hh==h),default=None)
        if best: m[h]={'person':best[1],'purity':round(best[0]/tot,3),'frames':tot}
    out[mid]=m
json.dump(out,open(hyp_dir+'/spkmap.json','w'),indent=1)
for k,v in out.items():print(k,{h:(d['person'],d['purity']) for h,d in v.items()})
