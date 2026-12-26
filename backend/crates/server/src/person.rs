//! Who is acting, when a sign-in in front of the server says so.
//!
//! The server knows no accounts. A desk puts a proxy with a sign-in before it, and the proxy writes the
//! person's name into the header that `SIAGA_USER_HEADER` names, over whatever the client sent there.
//! Without that setting the header is not read: on a server that is open to everybody, anybody could put
//! another person's name on an action.

use axum::extract::{Request, State};
use axum::middleware::Next;
use axum::response::Response;

use crate::state::SharedState;

const MAX_CHARS: usize = 64;

tokio::task_local! {
    static PERSON: Option<String>;
}

/// The person behind the request being handled, if the proxy named one.
pub fn current() -> Option<String> {
    PERSON.try_with(Clone::clone).ok().flatten()
}

/// Whether they may do more than look. The proxy of `infra/desk` refuses every change by a name that
/// starts with "watch-"; the server keeps from it what would get past that.
pub fn may_act() -> bool {
    !current().is_some_and(|name| name.starts_with("watch-"))
}

/// Reads the name from the request.
pub async fn named(State(state): State<SharedState>, request: Request, next: Next) -> Response {
    let header = state.config.user_header.as_ref();
    let value = header.and_then(|name| request.headers().get(name));
    let person = value
        .and_then(|v| std::str::from_utf8(v.as_bytes()).ok())
        .map(|name| name.trim().chars().take(MAX_CHARS).collect::<String>())
        .filter(|name| !name.is_empty());
    PERSON.scope(person, next.run(request)).await
}
