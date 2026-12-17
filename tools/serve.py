"""Local test server with range support (like GitHub Pages)."""
import http.server, os, re, sys
class H(http.server.SimpleHTTPRequestHandler):
    extensions_map={**http.server.SimpleHTTPRequestHandler.extensions_map,".mjs":"text/javascript",".js":"text/javascript",".wasm":"application/wasm",".webmanifest":"application/manifest+json"}
    def log_message(self,*a): pass
    def do_GET(self):
        m=re.match(r"bytes=(\d+)-(\d+)$",self.headers.get("Range","")); p=self.translate_path(self.path)
        if not m or not os.path.isfile(p): return super().do_GET()
        a,b=int(m[1]),min(int(m[2]),os.path.getsize(p)-1)
        with open(p,"rb") as f: f.seek(a); d=f.read(b-a+1)
        self.send_response(206); self.send_header("Content-Range",f"bytes {a}-{b}/{os.path.getsize(p)}"); self.send_header("Content-Length",str(len(d))); self.end_headers(); self.wfile.write(d)
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","app"))
http.server.ThreadingHTTPServer(("127.0.0.1",int(sys.argv[1]) if len(sys.argv)>1 else 8765),H).serve_forever()
