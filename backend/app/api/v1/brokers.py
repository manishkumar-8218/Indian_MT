from uuid import uuid4

import httpx
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

router = APIRouter(prefix="/brokers", tags=["brokers"])


class ToggleRequest(BaseModel):
    role: str = "data"  # "data" | "exec"
    active: bool = True


class CredentialsRequest(BaseModel):
    credentials: dict[str, str]


class CreateBrokerRequest(BaseModel):
    provider: str
    label: str


class ConnectBrokerRequest(BaseModel):
    provider: str
    label: str
    credentials: dict[str, str]


@router.get("")
def list_brokers(request: Request) -> dict:
    state = request.app.state.state
    registry = request.app.state.registry
    caps = {c["provider_id"]: c for c in registry.list_capabilities()}
    profiles = state.list_broker_profiles()
    enriched = []
    for p in profiles:
        c = caps.get(p["provider"], {})
        credentials_present = bool(request.app.state.secrets.get_credentials(p["id"]))
        enriched.append({**p, "capabilities": c, "credentials_present": credentials_present, "is_connected": p["auth_status"] == "CONNECTED" and credentials_present})
    return {"brokers": enriched}


@router.post("")
def create_broker_account(body: CreateBrokerRequest, request: Request) -> dict:
    provider = body.provider.strip().lower()
    label = body.label.strip()[:80]
    if not label:
        raise HTTPException(status_code=400, detail="Add a name for this broker account.")
    try:
        adapter = request.app.state.registry.get(provider)
    except KeyError:
        raise HTTPException(status_code=400, detail="Choose one of the supported direct broker adapters.")
    profile_id = f"{provider}_{uuid4().hex[:10]}"
    request.app.state.state.upsert_broker_profile(profile_id, provider, label)
    return {"ok": True, "profile_id": profile_id, "provider": provider, "label": label, "required_fields": adapter.capabilities().get("required_fields", [])}


async def _verify_provider_credentials(provider: str, credentials: dict[str, str]) -> None:
    """Read-only account profile/funds request before marking a broker connected."""
    if provider == "upstox_v3":
        url = "https://api.upstox.com/v2/user/profile"
        headers = {"Authorization": f"Bearer {credentials.get('access_token', '')}", "Accept": "application/json"}
        invalid_message = "Upstox did not accept this access token. Generate a current token and try again."
    elif provider == "dhan_v2":
        url = "https://api.dhan.co/fundlimit"
        headers = {"access-token": credentials.get("access_token", ""), "Accept": "application/json"}
        invalid_message = "Dhan did not accept this access token/client ID. Check both values and try again."
    elif provider == "angel_smartapi":
        url = "https://apiconnect.angelone.in/rest/secure/angelbroking/user/v1/getProfile"
        headers = {
            "Authorization": f"Bearer {credentials.get('access_token', '')}",
            "X-PrivateKey": credentials.get("api_key", ""),
            "X-ClientLocalIP": "127.0.0.1",
            "X-ClientPublicIP": "127.0.0.1",
            "X-MACAddress": "00:00:00:00:00:00",
            "X-UserType": "USER",
            "X-SourceID": "WEB",
            "Accept": "application/json",
        }
        invalid_message = "Angel One did not accept these credentials. Refresh the SmartAPI token and check the API key."
    else:
        raise HTTPException(status_code=400, detail="This provider cannot be connected directly here.")

    try:
        async with httpx.AsyncClient(timeout=12.0, follow_redirects=False) as client:
            response = await client.get(url, headers=headers)
    except httpx.TimeoutException:
        raise HTTPException(status_code=504, detail=f"{provider} did not respond in time. Try Connect again.")
    except httpx.RequestError:
        raise HTTPException(status_code=502, detail=f"Could not reach {provider}. Check the network and try again.")

    if response.status_code in (401, 403):
        raise HTTPException(status_code=401, detail=invalid_message)
    if not response.is_success:
        raise HTTPException(status_code=502, detail=f"{provider} connection check failed (HTTP {response.status_code}).")
    try:
        payload = response.json()
    except ValueError:
        raise HTTPException(status_code=502, detail=f"{provider} returned an unreadable connection response.")
    if provider == "upstox_v3" and payload.get("status") != "success":
        raise HTTPException(status_code=401, detail=invalid_message)
    if provider == "angel_smartapi" and payload.get("status") is False:
        raise HTTPException(status_code=401, detail=invalid_message)
    if provider == "dhan_v2" and not isinstance(payload, dict):
        raise HTTPException(status_code=401, detail=invalid_message)


@router.post("/connect")
async def connect_broker_account(body: ConnectBrokerRequest, request: Request) -> dict:
    provider = body.provider.strip().lower()
    label = body.label.strip()[:80]
    if not label:
        raise HTTPException(status_code=400, detail="Give this account a short name, for example ‘My Upstox’. ")
    try:
        adapter = request.app.state.registry.get(provider)
    except KeyError:
        raise HTTPException(status_code=400, detail="Choose Upstox, Dhan or Angel One for a direct connection.")
    required = adapter.capabilities().get("required_fields", [])
    missing = [field for field in required if not body.credentials.get(field, "").strip()]
    if missing:
        raise HTTPException(status_code=400, detail=f"Enter {', '.join(missing)} to connect this account.")
    await _verify_provider_credentials(provider, body.credentials)
    profile_id = f"{provider}_{uuid4().hex[:10]}"
    request.app.state.state.upsert_broker_profile(profile_id, provider, label)
    request.app.state.secrets.save_credentials(profile_id, body.credentials)
    request.app.state.state.set_broker_auth_status(profile_id, "CONNECTED")
    request.app.state.state.set_active_broker(profile_id, role="data", active=True)
    return {"ok": True, "profile_id": profile_id, "provider": provider, "label": label, "auth_status": "CONNECTED", "is_active_data": True, "supports_orders": bool(adapter.capabilities().get("supports_orders"))}


@router.post("/{profile_id}/toggle")
def toggle_broker(profile_id: str, body: ToggleRequest, request: Request) -> dict:
    state = request.app.state.state
    profiles = {p["id"]: p for p in state.list_broker_profiles()}
    if profile_id not in profiles:
        raise HTTPException(status_code=404, detail="Broker profile not found")
    state.set_active_broker(profile_id, role=body.role, active=body.active)
    return {"ok": True, "active_profile_id": profile_id, "role": body.role, "active": body.active}


@router.post("/{profile_id}/credentials")
async def save_credentials(profile_id: str, body: CredentialsRequest, request: Request) -> dict:
    state = request.app.state.state
    secrets = request.app.state.secrets
    profiles = {p["id"]: p for p in state.list_broker_profiles()}
    if profile_id not in profiles:
        raise HTTPException(status_code=404, detail="Broker profile not found")
    profile = profiles[profile_id]
    try:
        adapter = request.app.state.registry.get(profile["provider"])
    except KeyError:
        raise HTTPException(status_code=400, detail="This broker profile does not support direct credentials.")
    missing = [field for field in adapter.capabilities().get("required_fields", []) if not body.credentials.get(field, "").strip()]
    if missing:
        raise HTTPException(status_code=400, detail=f"Enter {', '.join(missing)} to connect this account.")
    await _verify_provider_credentials(profile["provider"], body.credentials)
    secrets.save_credentials(profile_id, body.credentials)
    state.set_broker_auth_status(profile_id, "CONNECTED")
    state.set_active_broker(profile_id, role="data", active=True)
    return {"ok": True, "profile_id": profile_id, "label": profile["label"], "provider": profile["provider"], "auth_status": "CONNECTED", "is_active_data": True}


@router.post("/{profile_id}/verify")
async def verify_broker_account(profile_id: str, request: Request) -> dict:
    state = request.app.state.state
    profile = next((p for p in state.list_broker_profiles() if p["id"] == profile_id), None)
    if not profile:
        raise HTTPException(status_code=404, detail="Broker account not found.")
    credentials = request.app.state.secrets.get_credentials(profile_id)
    if not credentials:
        raise HTTPException(status_code=400, detail="No saved credentials for this account. Connect it again.")
    try:
        await _verify_provider_credentials(profile["provider"], credentials)
    except HTTPException:
        state.set_broker_auth_status(profile_id, "EXPIRED_OR_INVALID")
        raise
    state.set_broker_auth_status(profile_id, "CONNECTED")
    return {"ok": True, "profile_id": profile_id, "label": profile["label"], "provider": profile["provider"], "auth_status": "CONNECTED"}
