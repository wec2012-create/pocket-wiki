import sys,zstandard,numpy as np,re
w=sys.argv[1]; txt=b"".join(open(f"{w}/text.bin.{i:03d}","rb").read() for i in range(3))
b=np.fromfile(f"{w}/blocks.bin.000",np.uint64).astype(int); want=set(sys.argv[2:]); junk=0;tot=0;ex=[]
for i in range(len(b)-1):
    for a in zstandard.decompress(txt[b[i]:b[i+1]]).decode().split("\0"):
        t=a.split("\n",1)[0]
        tot+=1
        m=re.search(r"\{\{|\}\}|\[\[|\]\]|<ref|\|",a)
        if m: junk+=1; ex.append((t,a[max(0,m.start()-40):m.start()+40])) if junk%400==1 else 0
        if t in want: print("=====",a[:1500],"\n ...\n",a[-700:])
print("articles with leftover markup",junk,"of",tot); [print(repr(e)) for e in ex[:14]]
