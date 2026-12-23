import UIKit
import WebKit

// Serves the bundled BlendeOS web app (Resources/web) under app://localhost
// so ES modules, IndexedDB and fetch work exactly like on a real site.
final class SchemeHandler: NSObject, WKURLSchemeHandler {
    private let base: URL

    private static let mime: [String: String] = [
        "html": "text/html",
        "js": "text/javascript",
        "mjs": "text/javascript",
        "css": "text/css",
        "json": "application/json",
        "png": "image/png",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "svg": "image/svg+xml",
        "webp": "image/webp",
        "ico": "image/x-icon",
        "glb": "model/gltf-binary",
        "gltf": "model/gltf+json",
        "bin": "application/octet-stream",
        "woff": "font/woff",
        "woff2": "font/woff2"
    ]

    override init() {
        base = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)
        super.init()
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else {
            task.didFailWithError(URLError(.badURL)); return
        }
        var rel = url.path
        if rel.hasPrefix("/") { rel.removeFirst() }
        if rel.isEmpty { rel = "index.html" }
        guard !rel.contains("..") else {
            task.didFailWithError(URLError(.fileDoesNotExist)); return
        }
        let file = base.appendingPathComponent(rel)
        guard file.path.hasPrefix(base.path),
              FileManager.default.fileExists(atPath: file.path) else {
            task.didFailWithError(URLError(.fileDoesNotExist)); return
        }
        let ext = file.pathExtension.lowercased()
        let mime = SchemeHandler.mime[ext] ?? "application/octet-stream"
        let data = (try? Data(contentsOf: file)) ?? Data()
        let enc = (ext == "html" || ext == "js" || ext == "mjs" || ext == "json" || ext == "css" || ext == "svg") ? "utf-8" : nil
        let resp = URLResponse(url: url, mimeType: mime, expectedContentLength: data.count, textEncodingName: enc)
        task.didReceive(resp)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

// Receives files the web app "downloads" (GLB export, JSON export)
// and hands them to the system Share sheet (Save to Files / share anywhere).
final class Downloader: NSObject, WKDownloadDelegate {
    weak var host: MainVC?
    private var dest: URL?

    func download(_ download: WKDownload,
                  decideDestinationUsing response: URLResponse,
                  suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let d = FileManager.default.temporaryDirectory
            .appendingPathComponent("export_" + suggestedFilename)
        try? FileManager.default.removeItem(at: d)
        dest = d
        completionHandler(d)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let d = dest else { return }
        dest = nil
        host?.share(fileURL: d)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        dest = nil
    }
}

final class MainVC: UIViewController, WKNavigationDelegate {
    private let downloader = Downloader()
    private var webView: WKWebView?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.102, green: 0.114, blue: 0.141, alpha: 1) // #1a1d24

        let cfg = WKWebViewConfiguration()
        cfg.setURLSchemeHandler(SchemeHandler(), forURLScheme: "app")
        cfg.websiteDataStore = .default() // IndexedDB/localStorage persist between launches
        downloader.host = self

        let wv = WKWebView(frame: view.bounds, configuration: cfg)
        wv.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        wv.navigationDelegate = self
        wv.scrollView.bounces = false
        wv.scrollView.contentInsetAdjustmentBehavior = .never
        view.addSubview(wv)
        webView = wv

        wv.load(URLRequest(url: URL(string: "app://localhost/index.html")!))
    }

    // Any response the web view cannot render inline (blob GLB/JSON download)
    // becomes a WKDownload instead of failing silently.
    func webView(_ webView: WKWebView,
                 decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(navigationResponse.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView,
                 navigationResponse: WKNavigationResponse,
                 didBecome download: WKDownload) {
        download.delegate = downloader
    }

    func share(fileURL: URL) {
        let vc = UIActivityViewController(activityItems: [fileURL], applicationActivities: nil)
        vc.popoverPresentationController?.sourceView = view
        present(vc, animated: true)
    }
}

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let w = UIWindow(frame: UIScreen.main.bounds)
        w.rootViewController = MainVC()
        w.makeKeyAndVisible()
        window = w
        return true
    }
}
