// Serves one Cloudflare Pages build at http://127.0.0.1:<port>/aura3d/, the path the site has in production, so an old and a
// new build can be compared on the phone. Pages itself serves the build at "/", where its scripts, which ask for
// /aura3d/assets/..., are not found. A loopback address keeps the secure context that WebGPU needs.
import Foundation
import Network

final class BuildProxy {
  private let upstream: String
  private let listener: NWListener
  private let queue = DispatchQueue(label: "build-proxy", attributes: .concurrent)
  private let session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.urlCache = nil
    config.httpMaximumConnectionsPerHost = 16
    return URLSession(configuration: config)
  }()

  init(upstream: String) throws {
    self.upstream = upstream
    let parameters = NWParameters.tcp
    parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
    listener = try NWListener(using: parameters)
  }

  /// The port, or nil when the listener could not start.
  func start() async -> UInt16? {
    listener.newConnectionHandler = { [weak self] connection in
      guard let self else { return }
      connection.start(queue: self.queue)
      self.read(connection, Data())
    }
    return await withCheckedContinuation { done in
      var finished = false
      listener.stateUpdateHandler = { [listener] state in
        guard !finished else { return }
        switch state {
        case .ready: finished = true; done.resume(returning: listener.port?.rawValue)
        case .failed, .cancelled: finished = true; done.resume(returning: nil)
        default: break
        }
      }
      listener.start(queue: DispatchQueue(label: "build-proxy-listener"))
    }
  }

  private func read(_ connection: NWConnection, _ buffer: Data) {
    if let end = buffer.range(of: Data("\r\n\r\n".utf8)) {
      answer(connection, String(decoding: buffer[..<end.lowerBound], as: UTF8.self), rest: Data(buffer[end.upperBound...]))
      return
    }
    connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 16) { [weak self] data, _, complete, error in
      guard let self, let data, error == nil, !complete || !data.isEmpty else { connection.cancel(); return }
      self.read(connection, buffer + data)
    }
  }

  private func answer(_ connection: NWConnection, _ head: String, rest: Data) {
    let lines = head.components(separatedBy: "\r\n"), first = lines[0].split(separator: " ")
    guard first.count == 3, first[0] == "GET" || first[0] == "HEAD", first[1].hasPrefix("/aura3d/"), let url = URL(string: upstream + first[1].dropFirst(7)) else {
      send(connection, 404, [:], Data("outside /aura3d/".utf8), rest: rest)
      return
    }
    var request = URLRequest(url: url, timeoutInterval: 60)
    request.httpMethod = String(first[0])
    for line in lines.dropFirst() {
      let parts = line.split(separator: ":", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
      if parts.count == 2, ["accept", "range"].contains(parts[0].lowercased()) { request.setValue(parts[1], forHTTPHeaderField: parts[0]) }
    }
    session.dataTask(with: request) { data, response, error in
      guard let response = response as? HTTPURLResponse else {
        self.send(connection, 502, [:], Data(String(describing: error).utf8), rest: rest)
        return
      }
      let dropped = ["content-encoding", "content-length", "transfer-encoding", "connection", "alt-svc", "strict-transport-security"]
      var headers: [String: String] = [:]
      for (key, value) in response.allHeaderFields { if let key = key as? String, !dropped.contains(key.lowercased()) { headers[key] = "\(value)" } }
      self.send(connection, response.statusCode, headers, data ?? Data(), rest: rest)
    }.resume()
  }

  private func send(_ connection: NWConnection, _ status: Int, _ headers: [String: String], _ body: Data, rest: Data) {
    var head = "HTTP/1.1 \(status) \(HTTPURLResponse.localizedString(forStatusCode: status))\r\nContent-Length: \(body.count)\r\n"
    for (key, value) in headers { head += "\(key): \(value)\r\n" }
    connection.send(content: Data((head + "\r\n").utf8) + body, completion: .contentProcessed { [weak self] error in
      if error == nil { self?.read(connection, rest) } else { connection.cancel() }
    })
  }
}
