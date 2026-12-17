import sys
from PIL import Image
k=sys.argv[1]; ns=[f"{k}-setup","downloading",f"{k}-home",f"{k}-answer",f"{k}-photo",f"{k}-find",f"{k}-article"]
im=[Image.open(f"data/test/{n}.png").convert("RGB").resize((440,900)) for n in ns]
m=Image.new("RGB",(450*len(im),900),"red"); [m.paste(i,(450*j,0)) for j,i in enumerate(im)]; m.save("data/test/montage.png")
