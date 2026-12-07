from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import secrets

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

router = APIRouter(prefix="/auth", tags=["app-auth"])
COOKIE_NAME = "imt_session"
SESSION_HOURS = 12
PBKDF2_ITERATIONS = 310_000


class AuthBody(BaseModel):
    username: str = Field(min_length=3, max_length=48)
    password: str = Field(min_length=10, max_length=256)


def _normalise_username(value: str) -> str:
    return value.strip().lower()


def _password_hash(password: str, salt_hex: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), PBKDF2_ITERATIONS).hex()


def _token_hash(token: str | None) -> str:
    return hashlib.sha256((token or "").encode("utf-8")).hexdigest()


def _new_session(request: Request, response: Response, username: str) -> dict:
    token = secrets.token_urlsafe(32)
    expires = datetime.now(timezone.utc) + timedelta(hours=SESSION_HOURS)
    request.app.state.state.create_app_session(_token_hash(token), username, expires.isoformat())
    response.set_cookie(
        COOKIE_NAME, token, max_age=SESSION_HOURS * 3600, httponly=True,
        secure=request.url.scheme == "https", samesite="lax", path="/",
    )
    return {"ok": True, "authenticated": True, "username": username}


@router.get("/status")
def auth_status(request: Request) -> dict:
    state = request.app.state.state
    token = request.cookies.get(COOKIE_NAME)
    authenticated = state.is_valid_app_session(_token_hash(token)) if token else False
    return {"configured": state.app_user_exists(), "authenticated": authenticated}


@router.post("/setup")
def setup_app_login(body: AuthBody, request: Request, response: Response) -> dict:
    state = request.app.state.state
    if state.app_user_exists():
        raise HTTPException(status_code=409, detail="Indian MT login is already set up. Please sign in.")
    username = _normalise_username(body.username)
    if not username.replace("_", "").replace("-", "").replace(".", "").isalnum():
        raise HTTPException(status_code=422, detail="Username can contain letters, numbers, dots, underscores, and hyphens only.")
    salt_hex = secrets.token_hex(16)
    if not state.create_app_user(username, salt_hex, _password_hash(body.password, salt_hex)):
        raise HTTPException(status_code=409, detail="Indian MT login was created in another session. Please sign in.")
    return _new_session(request, response, username)


@router.post("/login")
def login_app(body: AuthBody, request: Request, response: Response) -> dict:
    state = request.app.state.state
    if not state.app_user_exists():
        raise HTTPException(status_code=409, detail="Create your Indian MT login first.")
    username = _normalise_username(body.username)
    user = state.get_app_user(username)
    salt_hex = user["salt_hex"] if user else "00" * 16
    calculated = _password_hash(body.password, salt_hex)
    if not user or not hmac.compare_digest(calculated, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Username or password is incorrect.")
    return _new_session(request, response, username)


@router.post("/logout")
def logout_app(request: Request, response: Response) -> dict:
    token = request.cookies.get(COOKIE_NAME)
    if token:
        request.app.state.state.revoke_app_session(_token_hash(token))
    response.delete_cookie(COOKIE_NAME, path="/", httponly=True, samesite="lax")
    return {"ok": True, "authenticated": False}
