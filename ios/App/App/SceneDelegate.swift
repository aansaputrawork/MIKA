import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = MikaBridgeViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

private final class MikaBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(MikaVideoTransfer())
    }
}

@objc(MikaVideoTransfer)
public final class MikaVideoTransfer: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikaVideoTransfer"
    public let jsName = "MikaVideoTransfer"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "download", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "discard", returnType: CAPPluginReturnPromise)
    ]

    private struct Transfer {
        let task: URLSessionDownloadTask
        let timer: Timer
    }
    private var active: [String: Transfer] = [:]
    private var resumeData: [String: Data] = [:]
    private var completed: [String: URL] = [:]
    private let session = URLSession(configuration: .ephemeral)

    @objc public func download(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let jobId = UUID(uuidString: id),
              let source = call.getString("url").flatMap(URL.init(string:)),
              source.scheme?.lowercased() == "https", source.host != nil else {
            call.reject("Invalid video download request")
            return
        }
        let suffix = String((call.getString("name") ?? "").split(separator: ".").last ?? "")
        let validSuffix = suffix.range(of: "^[a-zA-Z0-9]{1,12}$", options: .regularExpression) != nil
        let destination = FileManager.default.temporaryDirectory
            .appendingPathComponent("mika-" + jobId.uuidString)
            .appendingPathExtension(validSuffix ? suffix : "mp4")
        DispatchQueue.main.async {
            guard self.active[id] == nil, self.completed[id] == nil else {
                call.reject("This video download is already running")
                return
            }
            let finish: (URL?, URLResponse?, Error?) -> Void = { file, response, error in
                var failure = error
                if failure == nil, let file, let http = response as? HTTPURLResponse,
                   (200...299).contains(http.statusCode) {
                    do { try FileManager.default.moveItem(at: file, to: destination) }
                    catch { failure = error }
                } else if failure == nil {
                    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                    failure = NSError(domain: "MikaVideoTransfer", code: status,
                                      userInfo: [NSLocalizedDescriptionKey: "Video download failed (HTTP \(status))"])
                }
                let result = failure
                DispatchQueue.main.async {
                    self.active.removeValue(forKey: id)?.timer.invalidate()
                    if let result {
                        call.reject(result.localizedDescription)
                    } else {
                        self.completed[id] = destination
                        call.resolve(["uri": destination.absoluteString])
                    }
                }
            }
            let task: URLSessionDownloadTask
            if let data = self.resumeData.removeValue(forKey: id) {
                task = self.session.downloadTask(withResumeData: data, completionHandler: finish)
            } else {
                task = self.session.downloadTask(with: source, completionHandler: finish)
            }
            let timer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self, weak task] _ in
                guard let self, let task else { return }
                self.notifyListeners("progress", data: [
                    "id": id,
                    "loaded": task.countOfBytesReceived,
                    "total": task.countOfBytesExpectedToReceive
                ])
            }
            self.active[id] = Transfer(task: task, timer: timer)
            task.resume()
        }
    }

    @objc public func stop(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { call.reject("Missing download identifier"); return }
        DispatchQueue.main.async {
            guard let transfer = self.active[id] else { call.resolve(); return }
            if call.getBool("retain") == true {
                transfer.task.cancel(byProducingResumeData: { data in
                    DispatchQueue.main.async {
                        self.resumeData[id] = data
                        call.resolve()
                    }
                })
            } else {
                transfer.task.cancel()
                self.resumeData.removeValue(forKey: id)
                call.resolve()
            }
        }
    }

    @objc public func discard(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { call.reject("Missing download identifier"); return }
        DispatchQueue.main.async {
            self.resumeData.removeValue(forKey: id)
            if let file = self.completed.removeValue(forKey: id) { try? FileManager.default.removeItem(at: file) }
            call.resolve()
        }
    }
}
