use super::*;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

fn injected(html: &str) -> String {
    String::from_utf8(inject(html.as_bytes()).to_vec())
        .unwrap()
        .replace(PICK_SCRIPT, "PICK")
}

#[test]
fn injects_first_in_head() {
    assert_eq!(
        injected("<!DOCTYPE html><html><HEAD lang=x><title>a</title></HEAD></html>"),
        "<!DOCTYPE html><html><HEAD lang=x><script>PICK</script><title>a</title></HEAD></html>"
    );
}

#[test]
fn injection_ignores_header_and_keeps_the_doctype_first() {
    assert_eq!(
        injected("<!doctype html><header>x</header>"),
        "<!doctype html><script>PICK</script><header>x</header>"
    );
    assert_eq!(injected("<p>x</p>"), "<script>PICK</script><p>x</p>");
}

#[test]
fn script_cannot_close_its_own_tag() {
    assert!(!PICK_SCRIPT.to_ascii_lowercase().contains("</script"));
}

#[test]
fn swaps_only_its_own_loopback_address() {
    let swap = |v| swap_port(v, 5000, 4321).map(|v| v.to_str().unwrap().to_owned());
    assert_eq!(swap("localhost:5000").as_deref(), Some("localhost:4321"));
    assert_eq!(
        swap("http://127.0.0.1:5000/a?b=1").as_deref(),
        Some("http://127.0.0.1:4321/a?b=1")
    );
    assert_eq!(swap("http://evil.example:5000"), None);
    assert_eq!(swap("http://localhost:50001/"), None);
    assert_eq!(swap("/relative"), None);
}

/// Minimal upstream: answers each connection with `response`, returns the
/// request head it saw.
async fn upstream(response: &'static str) -> (u16, tokio::sync::mpsc::Receiver<String>) {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let (tx, rx) = tokio::sync::mpsc::channel(4);
    tokio::spawn(async move {
        while let Ok((mut sock, _)) = listener.accept().await {
            let mut buf = vec![0; 8192];
            let n = sock.read(&mut buf).await.unwrap();
            let _ = tx.send(String::from_utf8_lossy(&buf[..n]).to_lowercase()).await;
            sock.write_all(response.as_bytes()).await.unwrap();
            // Upgraded connections echo one message.
            if response.starts_with("HTTP/1.1 101") {
                let n = sock.read(&mut buf).await.unwrap();
                sock.write_all(&buf[..n]).await.unwrap();
            }
        }
    });
    (port, rx)
}

async fn send(port: u16, request: String) -> TcpStream {
    let mut sock = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    sock.write_all(request.as_bytes()).await.unwrap();
    sock
}

fn run(test: impl std::future::Future<Output = ()>) {
    tauri::async_runtime::block_on(async {
        tokio::time::timeout(std::time::Duration::from_secs(10), test)
            .await
            .expect("proxy test timed out");
    });
}

#[test]
fn proxies_html_with_the_picker_and_without_the_sites_csp() {
    run(async {
        let (target, mut seen) = upstream(
            "HTTP/1.1 200 OK\r\ncontent-type: text/html\r\ncontent-security-policy: script-src 'none'\r\ncontent-length: 26\r\nconnection: close\r\n\r\n<head></head><p>hello</p>\n",
        )
        .await;
        let own = preview_proxy_start(target).await.unwrap();
        assert_eq!(preview_proxy_start(target).await.unwrap(), own);
        let mut sock = send(
            own,
            format!("GET / HTTP/1.1\r\nhost: localhost:{own}\r\norigin: http://localhost:{own}\r\naccept-encoding: gzip\r\nconnection: close\r\n\r\n"),
        )
        .await;
        let mut res = String::new();
        sock.read_to_string(&mut res).await.unwrap();
        assert!(res.starts_with("HTTP/1.1 200"), "{res}");
        assert!(res.contains("kaimu:pick"));
        assert!(res.ends_with("<p>hello</p>\n"));
        assert!(!res.to_lowercase().contains("content-security-policy"));
        let head = seen.recv().await.unwrap();
        assert!(head.contains(&format!("host: localhost:{target}")));
        assert!(head.contains(&format!("origin: http://localhost:{target}")));
        assert!(!head.contains("accept-encoding"));
    });
}

#[test]
fn refuses_a_foreign_host_before_contacting_the_dev_server() {
    run(async {
        let (target, mut seen) = upstream("HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n").await;
        let own = preview_proxy_start(target).await.unwrap();
        let mut sock = send(
            own,
            format!("GET / HTTP/1.1\r\nhost: evil.example:{own}\r\nconnection: close\r\n\r\n"),
        )
        .await;
        let mut res = String::new();
        sock.read_to_string(&mut res).await.unwrap();
        assert!(res.starts_with("HTTP/1.1 403"), "{res}");
        assert!(seen.try_recv().is_err());
    });
}

#[test]
fn tunnels_websocket_upgrades_both_ways() {
    run(async {
        let (target, _seen) = upstream(
            "HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: upgrade\r\n\r\n",
        )
        .await;
        let own = preview_proxy_start(target).await.unwrap();
        let mut sock = send(
            own,
            format!("GET /hmr HTTP/1.1\r\nhost: localhost:{own}\r\nupgrade: websocket\r\nconnection: upgrade\r\n\r\n"),
        )
        .await;
        let mut buf = [0; 1024];
        let n = sock.read(&mut buf).await.unwrap();
        assert!(buf[..n].starts_with(b"HTTP/1.1 101"));
        sock.write_all(b"ping").await.unwrap();
        let n = sock.read(&mut buf).await.unwrap();
        assert_eq!(&buf[..n], b"ping");
    });
}
