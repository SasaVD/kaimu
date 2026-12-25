//! Loopback reverse proxy between the preview iframe and a local dev server.
//! It adds the element picker (`pick.js`) to HTML pages and passes everything
//! else through, including WebSocket upgrades for hot reload.
//!
//! The approach (inject from a proxy, so no build plugin is needed) follows
//! Ship Studio's preview proxy, <https://github.com/ship-studio/ship-studio>.
//!
//! Security posture: binds 127.0.0.1, forwards only to loopback, and refuses
//! any `Host` but its own. That check matters: the proxy rewrites `Host` for
//! the dev server, so without it a DNS-rebinding page would get past the dev
//! server's own host check.

use std::collections::HashMap;
use std::convert::Infallible;
use std::sync::LazyLock;

use bytes::Bytes;
use http_body_util::{combinators::BoxBody, BodyExt, Full, Limited};
use hyper::body::Incoming;
use hyper::header::{self, HeaderMap, HeaderValue};
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use tokio::net::{TcpListener, TcpStream};

const PICK_SCRIPT: &str = include_str!("pick.js");
const MAX_HTML_BYTES: usize = 50 * 1024 * 1024;

type Body = BoxBody<Bytes, hyper::Error>;

/// Dev-server port -> proxy port. Proxies live until the app exits: they are
/// idle when unused, and a stable port keeps the previewed site's storage.
static PROXIES: LazyLock<tokio::sync::Mutex<HashMap<u16, u16>>> =
    LazyLock::new(|| tokio::sync::Mutex::new(HashMap::new()));

/// Start (or reuse) the proxy for a dev server on `localhost:<port>`.
#[tauri::command]
pub async fn preview_proxy_start(port: u16) -> Result<u16, String> {
    let mut proxies = PROXIES.lock().await;
    if let Some(existing) = proxies.get(&port) {
        return Ok(*existing);
    }
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|e| format!("preview proxy bind: {e}"))?;
    let own = listener
        .local_addr()
        .map_err(|e| format!("preview proxy address: {e}"))?
        .port();
    tauri::async_runtime::spawn(serve(listener, own, port));
    proxies.insert(port, own);
    log::info!("preview proxy :{own} -> :{port}");
    Ok(own)
}

async fn serve(listener: TcpListener, own: u16, target: u16) {
    loop {
        let stream = match listener.accept().await {
            Ok((stream, _)) => stream,
            Err(e) => {
                // Usually fd exhaustion; back off instead of spinning.
                log::warn!("preview proxy accept: {e}");
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                continue;
            }
        };
        tokio::spawn(async move {
            let service = service_fn(move |req| async move {
                Ok::<_, Infallible>(handle(req, own, target).await)
            });
            let _ = hyper::server::conn::http1::Builder::new()
                .serve_connection(TokioIo::new(stream), service)
                .with_upgrades()
                .await;
        });
    }
}

async fn handle(req: Request<Incoming>, own: u16, target: u16) -> Response<Body> {
    if !is_own_host(req.headers(), own) {
        return message(StatusCode::FORBIDDEN, "Unexpected Host header.");
    }
    match forward(req, own, target).await {
        Ok(res) => res,
        Err(e) => message(
            StatusCode::BAD_GATEWAY,
            &format!("The dev server on port {target} did not answer: {e}"),
        ),
    }
}

async fn forward(
    mut req: Request<Incoming>,
    own: u16,
    target: u16,
) -> Result<Response<Body>, Box<dyn std::error::Error + Send + Sync>> {
    prepare_request_headers(req.headers_mut(), own, target);
    let is_get = req.method() == Method::GET;
    let client_upgrade = req
        .headers()
        .contains_key(header::UPGRADE)
        .then(|| hyper::upgrade::on(&mut req));

    let stream = connect(target).await?;
    let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(stream)).await?;
    tokio::spawn(async move {
        let _ = conn.with_upgrades().await;
    });
    let mut res = sender.send_request(req).await?;

    if res.status() == StatusCode::SWITCHING_PROTOCOLS {
        if let Some(client) = client_upgrade {
            let upstream = hyper::upgrade::on(&mut res);
            tokio::spawn(async move {
                if let (Ok(client), Ok(upstream)) = (client.await, upstream.await) {
                    let _ = tokio::io::copy_bidirectional(
                        &mut TokioIo::new(client),
                        &mut TokioIo::new(upstream),
                    )
                    .await;
                }
            });
        }
        return Ok(res.map(|b| b.boxed()));
    }

    rewrite_location(res.headers_mut(), own, target);
    if !(is_get && is_plain_html(res.headers())) {
        return Ok(res.map(|b| b.boxed()));
    }
    let (mut parts, body) = res.into_parts();
    let html = Limited::new(body, MAX_HTML_BYTES).collect().await?.to_bytes();
    let html = inject(&html);
    // The site's own policy would block the injected script or the framing.
    // This affects the local preview only.
    parts.headers.remove(header::CONTENT_SECURITY_POLICY);
    parts.headers.remove(header::X_FRAME_OPTIONS);
    parts.headers.remove(header::TRANSFER_ENCODING);
    parts.headers.insert(header::CONTENT_LENGTH, html.len().into());
    Ok(Response::from_parts(parts, full(html)))
}

/// Dev servers listen on either loopback family (`localhost` is often ::1).
async fn connect(port: u16) -> std::io::Result<TcpStream> {
    match TcpStream::connect(("127.0.0.1", port)).await {
        Ok(stream) => Ok(stream),
        Err(_) => TcpStream::connect(("::1", port)).await,
    }
}

fn is_own_host(headers: &HeaderMap, own: u16) -> bool {
    headers
        .get(header::HOST)
        .and_then(|h| h.to_str().ok())
        .is_some_and(|h| h == format!("localhost:{own}") || h == format!("127.0.0.1:{own}"))
}

fn prepare_request_headers(headers: &mut HeaderMap, own: u16, target: u16) {
    // HTML must arrive uncompressed to be edited.
    headers.remove(header::ACCEPT_ENCODING);
    for name in [header::HOST, header::ORIGIN, header::REFERER] {
        // Only the proxy's own address is translated. A foreign Origin passes
        // through untouched, so the dev server can still reject it.
        if let Some(value) = headers.get(&name).and_then(|v| v.to_str().ok()) {
            if let Some(value) = swap_port(value, own, target) {
                headers.insert(name, value);
            }
        }
    }
}

/// Redirects to the dev server's absolute URL must stay inside the proxy.
fn rewrite_location(headers: &mut HeaderMap, own: u16, target: u16) {
    if let Some(value) = headers.get(header::LOCATION).and_then(|v| v.to_str().ok()) {
        if let Some(value) = swap_port(value, target, own) {
            headers.insert(header::LOCATION, value);
        }
    }
}

/// `[http://]localhost:<from>[/...]` with the port replaced, or `None` when the
/// value names any other address.
fn swap_port(value: &str, from: u16, to: u16) -> Option<HeaderValue> {
    let (scheme, rest) = match value.strip_prefix("http://") {
        Some(rest) => ("http://", rest),
        None => ("", value),
    };
    let (authority, path) = rest.split_at(rest.find(['/', '?', '#']).unwrap_or(rest.len()));
    let (host, port) = authority.rsplit_once(':')?;
    if !matches!(host, "localhost" | "127.0.0.1") || port != from.to_string() {
        return None;
    }
    HeaderValue::from_str(&format!("{scheme}{host}:{to}{path}")).ok()
}

fn is_plain_html(headers: &HeaderMap) -> bool {
    let html = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.trim_start().to_ascii_lowercase().starts_with("text/html"));
    html && !headers.contains_key(header::CONTENT_ENCODING)
}

/// Insert the picker as the first thing in `<head>`, so it runs before any of
/// the page's scripts. Falls back to after `<html>`, then after the doctype
/// (never before it, which would switch the page to quirks mode).
fn inject(html: &[u8]) -> Bytes {
    let at = ["<head", "<html", "<!doctype"]
        .iter()
        .find_map(|tag| end_of_tag(html, tag.as_bytes()))
        .unwrap_or(0);
    let mut out = Vec::with_capacity(html.len() + PICK_SCRIPT.len() + 32);
    out.extend_from_slice(&html[..at]);
    out.extend_from_slice(b"<script>");
    out.extend_from_slice(PICK_SCRIPT.as_bytes());
    out.extend_from_slice(b"</script>");
    out.extend_from_slice(&html[at..]);
    out.into()
}

/// Offset just past the first `<tag ...>`; `<head` does not match `<header>`.
fn end_of_tag(html: &[u8], tag: &[u8]) -> Option<usize> {
    let start = html.windows(tag.len() + 1).position(|w| {
        let next = w[tag.len()];
        w[..tag.len()].eq_ignore_ascii_case(tag) && (next == b'>' || next.is_ascii_whitespace())
    })?;
    let close = html[start..].iter().position(|b| *b == b'>')?;
    Some(start + close + 1)
}

fn full(bytes: Bytes) -> Body {
    Full::new(bytes).map_err(|never| match never {}).boxed()
}

fn message(status: StatusCode, text: &str) -> Response<Body> {
    let mut res = Response::new(full(Bytes::from(text.to_owned())));
    *res.status_mut() = status;
    res.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/plain; charset=utf-8"),
    );
    res
}

#[cfg(test)]
mod tests;
