import React, { useState } from "react";
import AuthStory from './AuthStory';
import BrandMark from './BrandMark';
import { useNavigate, useLocation } from "react-router-dom";

const API_URL = "https://final-project-hc7h.onrender.com";
const LOGIN_MESSAGES = {
    invalid_credentials: "電子信箱或密碼無法驗證，請確認使用的是平台帳號。",
    email_not_confirmed: "電子信箱尚未驗證，請先完成驗證再登入。",
    login_rejected: "目前無法登入此帳號，請聯絡平台管理員。",
};

export default function Login({ setToken }) {
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [error, setError] = useState(null);

    const navigate = useNavigate();
    const location = useLocation();
    const redirectTo = location.state?.from || "/";
    const fromProtectedPage = location.state?.from && location.state.from !== "/";

    async function handleLogin() {
        setError(null);

        try {
            const res = await fetch(`${API_URL}/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    email: email.trim(),
                    password,
                }),
            });

            if (!res.ok) {
                const { detail } = await res.json().catch(() => ({}));
                if (res.status === 422) {
                    setError("請檢查電子信箱格式，例如 name@example.com。");
                } else if (res.status === 429) {
                    setError("登入嘗試過於頻繁，請稍後再試。");
                } else if (res.status >= 500) {
                    setError("登入服務暫時無法使用，請稍後再試。");
                } else {
                    setError(LOGIN_MESSAGES[detail] || "登入失敗，請確認帳號資料後再試。");
                }
                return;
            }

            const data = await res.json();

            localStorage.setItem("access_token", data.access_token);
            localStorage.setItem("refresh_token", data.refresh_token);
            setToken(data.access_token);
            navigate(redirectTo, { replace: true });
        } catch {
            setError("無法完成登入，請確認後端服務已啟動後再試。");
        }
    }

    return (
        <div className="auth-page">
            <AuthStory />
            <form
                className="auth-card"
                onSubmit={(e) => {
                    e.preventDefault();
                    handleLogin();
                }}
            >
                <div className="auth-icon"><BrandMark /></div>
                <h1>歡迎回來</h1>
                {fromProtectedPage && (
                    <p className="auth-alert" style={{ marginBottom: '12px', color: '#b45309', background: '#fff7ed', border: '1px solid #fdba74', borderRadius: '8px', padding: '10px 12px', fontSize: '14px' }}>
                        請先登入後，再繼續查看這個頁面。
                    </p>
                )}
                <p className="intro">登入後繼續你的學習旅程。</p>

                <label className="field">
                    <span>電子信箱</span>
                    <input
                        placeholder="name@example.com"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                    />
                </label>

                <label className="field">
                    <span>密碼</span>
                    <input
                        type="password"
                        placeholder="輸入你的密碼"
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                    />
                </label>

                {error && (
                    <p className="auth-error" role="alert">
                        {error}
                    </p>
                )}

                <button
                    type="submit"
                    className="auth-submit"
                >
                    登入學習空間
                </button>

                {/* <div className="text-center mt-4">
                    <span className="text-gray-600">
                        沒有帳號？
                    </span>{" "}
                    <Link
                        to="/register"
                        className="text-blue-600 hover:underline"
                    >
                        立即註冊
                    </Link>
                </div> */}
            </form>
        </div>
    );
}
