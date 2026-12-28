import server


def test_cors_uses_only_explicit_origins_without_wildcards():
    cors_middleware = next(
        middleware for middleware in server.app.user_middleware
        if middleware.cls is server.CORSMiddleware
    )

    assert cors_middleware.kwargs["allow_origins"] == server.configured_cors_origins
    assert "*" not in cors_middleware.kwargs["allow_origins"]
    assert "allow_origin_regex" not in cors_middleware.kwargs
