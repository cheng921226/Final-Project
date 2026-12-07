import React, { useState } from "react";
import AuthStory from './AuthStory';
import BrandMark from './BrandMark';
import { useNavigate, useLocation } from "react-router-dom";

const API_URL = "https://final-project-hc7h.onrender.com";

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
                    email,
                    password,
                }),
            });

            if (!res.ok) {
                const err = await res.json();
                throw new Error("登入失敗" || err.detail);
            }

            const data = await res.json();

            localStorage.setItem("access_token", data.access_token);
            localStorage.setItem("refresh_token", data.refresh_token);
            setToken(data.access_token);
            navigate(redirectTo, { replace: true });
        } catch (err) {
            setError(err.message);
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
                    <p className="auth-error">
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
