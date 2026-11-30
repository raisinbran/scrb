import importlib.util,os,sys,json,glob
spec=importlib.util.spec_from_file_location("sd",os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..","eval","score_der.py"));sd=importlib.util.module_from_spec(spec);spec.loader.exec_module(sd)
ref_dir,hyp_dir=sys.argv[1:3];collar=0.25
tot=dict(t=0,m=0,f=0,c=0);rows=[]
for hp in sorted(glob.glob(hyp_dir+'/m*.txt')):
    mid=os.path.basename(hp)[:-4]
    ref=sd.load_hypothesis(f'{ref_dir}/{mid}.txt');hyp=sd.load_hypothesis(hp)
    n=int(max(e for _,e,_ in ref+hyp)/sd.FRAME)+1
    rf,hf=sd.to_frames(ref,n),sd.to_frames(hyp,n)
    scored=[True]*n;c=int(collar/sd.FRAME)
    for s,e,_ in ref:
        for edge in (int(s/sd.FRAME),int(e/sd.FRAME)):
            for i in range(max(0,edge-c),min(n,edge+c)):scored[i]=False
    ov={}
    for i in range(n):
        if scored[i]:
            for r in rf[i]:
                for h in hf[i]:ov[(r,h)]=ov.get((r,h),0)+1
    rs={k for _,_,k in ref};hs={k for _,_,k in hyp}
    mp=sd.best_mapping(rs,hs,ov)
    t=m=f=cf=0
    for i in range(n):
        if not scored[i]:continue
        r,h=rf[i],hf[i];nr,nh=len(r),len(h)
        cor=sum(1 for s in r if mp.get(s) in h)
        t+=nr;m+=max(0,nr-nh);f+=max(0,nh-nr);cf+=min(nr,nh)-cor
    rows.append(dict(meeting=mid,ref_spk=len(rs),hyp_spk=len(hs),mapped=len(mp),der=round((m+f+cf)/t,4),miss=round(m/t,4),fa=round(f/t,4),conf=round(cf/t,4),scored_s=round(t/100)))
    for k,v in zip('tmfc',(t,m,f,cf)):tot[k]+=v
for r in rows:print(r)
print('POOLED DER',round((tot['m']+tot['f']+tot['c'])/tot['t'],4),'miss',round(tot['m']/tot['t'],4),'fa',round(tot['f']/tot['t'],4),'conf',round(tot['c']/tot['t'],4))
print('MEAN DER',round(sum(r['der'] for r in rows)/len(rows),4),'n',len(rows))
json.dump(rows,open(hyp_dir+'/scores.json','w'))
