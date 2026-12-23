import http.server, os, sys

DIR = os.path.dirname(os.path.abspath(__file__))
ROOT = DIR

class H(http.server.SimpleHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    request_queue_size = 64
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()
    def log_message(self, *a): pass

if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 4177
    if len(sys.argv) > 2:
        ROOT = os.path.abspath(sys.argv[2])
    http.server.ThreadingHTTPServer(('0.0.0.0', port), H).serve_forever()
