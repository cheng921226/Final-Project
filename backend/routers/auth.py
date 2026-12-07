import logging

from database.supabase import SUPABASE_KEY, SUPABASE_URL, supabase_admin
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, EmailStr, Field
from supabase import create_client
from supabase_auth.errors import AuthApiError

router = APIRouter()
logger = logging.getLogger(__name__)


class RegisterRequest(BaseModel):
    name: str
    student_number: str = Field(min_length=1, max_length=50)
    email: EmailStr
    password: str


@router.post("/register")
def register(data: RegisterRequest):
    try:
        res = supabase_admin.auth.admin.create_user(
            {
                "email": data.email,
                "password": data.password,
                "email_confirm": True,
                "user_metadata": {
                    "name": data.name.strip(),
                    "student_number": data.student_number.strip().upper(),
                },
            }
        )

        user = res.user

        if user is None:
            raise HTTPException(400, detail="Create user failed")

        return {"message": "register success"}
    except Exception as e:
        raise HTTPException(400, detail=str(e))


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class RefreshRequest(BaseModel):
    refresh_token: str


@router.post("/login")
def login(data: LoginRequest):
    try:
        # Keep the service-role client stateless. Signing in on that shared
        # client would replace its Authorization header with the user's token
        # and make later admin writes subject to that user's RLS policies.
        auth_client = create_client(SUPABASE_URL, SUPABASE_KEY)
        res = auth_client.auth.sign_in_with_password(
            {"email": data.email, "password": data.password}
        )

        return {
            "access_token": res.session.access_token,
            "refresh_token": res.session.refresh_token,
            "user": {"auth_id": res.user.id, "email": res.user.email},
        }

    except AuthApiError as exc:
        if exc.code == "invalid_credentials":
            raise HTTPException(401, detail="invalid_credentials") from exc
        if exc.code == "email_not_confirmed":
            raise HTTPException(403, detail="email_not_confirmed") from exc
        if exc.status == 429:
            raise HTTPException(429, detail="login_rate_limited") from exc
        logger.warning("Login provider rejected request (code=%s, status=%s)", exc.code, exc.status)
        if exc.status == 400 or exc.status == 422:
            raise HTTPException(400, detail="login_rejected") from exc
        raise HTTPException(503, detail="login_unavailable") from exc
    except Exception as exc:
        logger.warning("Login provider failed (%s)", type(exc).__name__)
        raise HTTPException(503, detail="login_unavailable") from exc


@router.post("/refresh")
def refresh_session(data: RefreshRequest):
    try:
        # Use a request-scoped client because refresh tokens rotate after use.
        # Sharing auth session state between concurrent FastAPI requests can
        # otherwise cause one student's session to affect another request.
        auth_client = create_client(SUPABASE_URL, SUPABASE_KEY)
        res = auth_client.auth.refresh_session(data.refresh_token)

        if not res.session:
            raise HTTPException(status_code=401, detail="Session refresh failed")

        return {
            "access_token": res.session.access_token,
            "refresh_token": res.session.refresh_token,
        }
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid refresh token")


@router.post("/logout")
def logout():
    return {"message": "logout success"}
