import UIKit
import AVFoundation
import Capacitor
import WebKit
import Security
import Vision

/// نسخة ثانية من تقدّم الطالب في Keychain: تبقى بعد حذف التطبيق، وترجع عند تثبيته من جديد على نفس الجهاز.
/// ThisDeviceOnly: لا تغادر الجهاز ولا تُرفع إلى iCloud.
enum ProgressBackup {
    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.englishstars.progress",
        kSecAttrAccount as String: "nujoom-v3"
    ]

    static func read() -> String? {
        var q = query
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func write(_ json: String) {
        let attrs: [String: Any] = [
            kSecValueData as String: Data(json.utf8),
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]
        if SecItemUpdate(query as CFDictionary, attrs as CFDictionary) == errSecItemNotFound {
            SecItemAdd(query.merging(attrs) { $1 } as CFDictionary, nil)
        }
    }
}

/// يقرأ ضربات القلم كنص إنجليزي على الجهاز (Vision). بلا تصحيح لغوي، حتى لا يصحّح خطأ الطالب الإملائي.
enum HandwritingReader {
    static func read(_ body: Any, done: @escaping ([String]) -> Void) {
        guard let dict = body as? [String: Any],
              let w = (dict["w"] as? NSNumber)?.doubleValue, let h = (dict["h"] as? NSNumber)?.doubleValue,
              w > 10, h > 10, w < 4000, h < 4000,
              let strokes = dict["strokes"] as? [[[NSNumber]]], !strokes.isEmpty,
              let image = render(strokes, CGSize(width: w, height: h)) else { return done([]) }
        DispatchQueue.global(qos: .userInitiated).async {
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.usesLanguageCorrection = false
            request.recognitionLanguages = ["en-US"]
            try? VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
            let lines = ((request.results as? [VNRecognizedTextObservation]) ?? [])
                .sorted { $0.boundingBox.minX < $1.boundingBox.minX }
            var texts: [String] = []
            if lines.count == 1 {
                texts = lines[0].topCandidates(3).map { $0.string }
            } else if lines.count > 1 {
                texts = [lines.compactMap { $0.topCandidates(1).first?.string }.joined()]
            }
            DispatchQueue.main.async { done(texts) }
        }
    }

    private static func render(_ strokes: [[[NSNumber]]], _ size: CGSize) -> CGImage? {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        format.opaque = true
        return UIGraphicsImageRenderer(size: size, format: format).image { ctx in
            UIColor.white.setFill()
            ctx.fill(CGRect(origin: .zero, size: size))
            UIColor.black.setStroke()
            UIColor.black.setFill()
            for stroke in strokes {
                let pts = stroke.compactMap { $0.count == 2 ? CGPoint(x: $0[0].doubleValue, y: $0[1].doubleValue) : nil }
                guard let first = pts.first else { continue }
                if pts.count == 1 {
                    UIBezierPath(arcCenter: first, radius: 3.2, startAngle: 0, endAngle: .pi * 2, clockwise: true).fill()
                    continue
                }
                let path = UIBezierPath()
                path.lineWidth = 5
                path.lineCapStyle = .round
                path.lineJoinStyle = .round
                path.move(to: first)
                pts.dropFirst().forEach { path.addLine(to: $0) }
                path.stroke()
            }
        }.cgImage
    }
}

/// js/store.js يقرأ window.__NUJOOM_BACKUP إذا كان تخزينه فارغاً، ويرسل كل حفظ عبر nujoomBackup.
class MainViewController: CAPBridgeViewController, WKScriptMessageHandler, WKScriptMessageHandlerWithReply {
    private let queue = DispatchQueue(label: "com.englishstars.backup")

    override func capacitorDidLoad() {
        guard let ucc = webView?.configuration.userContentController else { return }
        if let saved = ProgressBackup.read(),
           let json = try? JSONSerialization.data(withJSONObject: [saved]),
           let literal = String(data: json, encoding: .utf8) {
            ucc.addUserScript(WKUserScript(source: "window.__NUJOOM_BACKUP = \(literal)[0];", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        ucc.add(self, name: "nujoomBackup")
        ucc.addScriptMessageHandler(self, contentWorld: .page, name: "nujoomRead")
    }

    /// js/handwriting.js يرسل ضربات الإملاء وينتظر ما قُرئ منها
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.name == "nujoomRead", message.frameInfo.isMainFrame else { return replyHandler([String](), nil) }
        HandwritingReader.read(message.body) { replyHandler($0, nil) }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let json = message.body as? String, json.utf8.count < 3_000_000 else { return }
        queue.async { ProgressBackup.write(json) }
    }
}

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // النطق هو محتوى التطبيق الأساسي: بدون هذا يكتم زر الصامت في الآيفون
        // كل الأصوات داخل WebView، فيظن الطفل أن التطبيق لا يتكلم.
        // mixWithOthers لا يوقف موسيقى أو صوتاً آخر يعمل على الجهاز.
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio, options: [.mixWithOthers])
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}
