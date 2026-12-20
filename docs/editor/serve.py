import http.server, functools, os
DIR = os.path.dirname(os.path.abspath(__file__))
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw): super().__init__(*a, directory=DIR, **kw)
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()
    def log_message(self, *a): pass
if __name__ == '__main__':
    import sys
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 4177
    directory = sys.argv[2] if len(sys.argv) > 2 else DIR
    DIR2 = os.path.abspath(directory)
    class H2(H):
        def __init__(self, *a, **kw): super().__init__(*a, directory=DIR2, **kw)
    http.server.ThreadingHTTPServer(('0.0.0.0', port), H2).serve_forever()
