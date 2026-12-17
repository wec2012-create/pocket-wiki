from PIL import Image, ImageDraw
S=2048; im=Image.new("RGB",(S,S),"#1f4d3d"); d=ImageDraw.Draw(im)
# an open book whose pages form a speech bubble
d.rounded_rectangle((400,520,1648,1330),110,fill="#f5f3ee")
d.polygon([(850,1300),(1198,1300),(1024,1590)],fill="#f5f3ee")
d.rectangle((1008,520,1040,1330),fill="#1f4d3d")
for i,y in enumerate((710,880,1050)):
    d.rounded_rectangle((540,y,880 if i<2 else 760,y+52),26,fill="#e0912f" if i==0 else "#b9c7bf")
    d.rounded_rectangle((1168,y,1508 if i<2 else 1390,y+52),26,fill="#b9c7bf")
for n,s in (("icon-512",512),("icon-192",192),("apple-touch-icon",180)): im.resize((s,s),Image.LANCZOS).save(f"app/{n}.png")
