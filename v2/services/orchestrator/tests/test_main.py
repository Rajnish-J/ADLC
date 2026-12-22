from app.__main__ import HOST, parse_args
from app.db.engine import sqlalchemy_url


def test_listens_on_localhost_by_default() -> None:
    args = parse_args([])
    assert (args.host, args.reload) == (HOST, False)
    assert HOST == "127.0.0.1"


def test_the_host_and_reload_can_be_set() -> None:
    args = parse_args(["--host", "0.0.0.0", "--reload"])
    assert (args.host, args.reload) == ("0.0.0.0", True)


def test_the_database_url_uses_psycopg() -> None:
    assert sqlalchemy_url("postgres://u:p@db:5432/adlc") == "postgresql+psycopg://u:p@db:5432/adlc"
    assert sqlalchemy_url("postgresql://u:p@db/adlc") == "postgresql+psycopg://u:p@db/adlc"
