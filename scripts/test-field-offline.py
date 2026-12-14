"""Smoke test do build local (VITE_API_URL=/api, PORT=8080).
Execute com Python, Playwright e Chromium. A API de campo usa dados fictícios.
"""

import shutil
from playwright.sync_api import sync_playwright
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

url = "http://127.0.0.1:8080"
day = datetime.now(timezone(timedelta(hours=-3))).date()
tasks = [
    dict(
        id=str(i),
        title="Trabalho " + str(i),
        companyId="c",
        farmId="f",
        category="sangria",
        status="planejada",
        priority="media",
        scheduledAt=str(day + timedelta(days=i)) + "T17:00:00-03:00",
    )
    for i in [0, 1]
]
farm = dict(
    id="f",
    companyId="c",
    name="Fazenda teste",
    latitude=-20,
    longitude=-48,
    plots=[],
    photoUrls=[],
)
me = dict(
    user=dict(id="u", email="teste@example.invalid", fullName="Teste"),
    primaryRole="sangrador",
    isAdmin=False,
    roles=["sangrador"],
    assignments=[dict(id="a", role="sangrador", farm=farm)],
    companies=[dict(id="c", name="Teste", requireGeolocation=True)],
)
tables = [
    dict(tappingTableId=str(i), name="Tabela " + str(i), treeCount=100) for i in [1, 2]
]
data = {
    "/field/me": me,
    "/field/tappers": [dict(id="t", fullName="Sangrador teste")],
    "/field/tapper-plots": [dict(id="p", name="Talhão A", tables=tables)],
    "/field/tapper-tables": [
        dict(id=str(i), tappingTable=dict(id=str(i), name="Tabela " + str(i)))
        for i in [1, 2]
    ],
    "/tappers/rotation": dict(
        needsReset=False, suggestedTableId="1", orderedLinks=tables
    ),
    "/field/tapping-tasks": [dict(code="TC", label="Tarefa local", active=True)],
    "/scheduled-tasks": tasks,
}
sent = []
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=shutil.which("chromium"), headless=True)
    c = b.new_context(
        permissions=["geolocation"],
        geolocation={"latitude": -20, "longitude": -48},
        timezone_id="America/Sao_Paulo",
    )

    def api(route):
        path = urlparse(route.request.url).path[4:]
        if path == "/field/checkin":
            sent.append(route.request.post_data_json)
        route.fulfill(json=data.get(path, []))

    c.route("**/api/**", api)

    def page():
        p = c.new_page()
        p.set_default_timeout(9000)
        p.on("pageerror", lambda e: print("error", str(e)[:130]))
        return p

    data["/auth/login"] = {
        "access_token": "x.eyJzdWIiOiJ1In0.x",
        "refresh_token": "local-test",
    }
    data["/auth/me"] = me["user"]
    p = page()
    p.goto(url + "/auth")
    p.locator("input[name=email]").fill("teste@example.invalid")
    p.locator("input[name=password]").fill("test-password")
    p.locator("button[type=submit]").click()
    p.wait_for_url("**/dashboard")
    p.goto(url + "/campo", wait_until="domcontentloaded")
    try:
        p.get_by_text("Pronto para trabalhar offline", exact=False).first.wait_for(
            timeout=20000
        )
        print("PREPARED")
        p.close()
        c.unroute("**/api/**", api)
        # O navegador também pode indicar conexão quando a API está fora.
        c.route("**/api/**", lambda route: route.abort())
        p = page()
        p.goto(url + "/auth", wait_until="domcontentloaded")
        p.get_by_text("Fazer check-in", exact=True).wait_for()
        p.close()
        c.unroute("**/api/**")
        print("UNREACHABLE API OK")
        c.set_offline(True)
        for path in ["/", "/dashboard", "/campo", "/auth?_v=retry"]:
            p = page()
            p.goto(url + path, wait_until="domcontentloaded")
            p.get_by_text("Fazer check-in", exact=True).wait_for()
            p.close()
        print("OFFLINE ENTRY OK")
        p = page()
        p.goto(url + "/auth", wait_until="domcontentloaded")
        p.get_by_text("Fazer check-in", exact=True).click()
        p.get_by_text("Confirmar check-in", exact=True).click()
        p.wait_for_function("!!localStorage.getItem('vertex.field.checkin.v2:u')")
        print("CHECKIN")
        p.goto(url + "/campo/agenda", wait_until="domcontentloaded")
        p.get_by_text("Trabalho 0").first.wait_for()
        p.get_by_text("Semana", exact=True).first.click()
        p.get_by_text("Trabalho 1").first.wait_for()
        print("AGENDA")
        p.goto(url + "/campo/sangria", wait_until="domcontentloaded")
        p.get_by_text("Sangrador teste", exact=False).first.wait_for()
        p.get_by_text("Selecione a tabela").click()
        p.get_by_role("option", name="Tabela 1").click()
        p.get_by_text("Previsão para amanhã", exact=False).wait_for()
        assert (
            "Tabela 2"
            in p.get_by_text("Previsão para amanhã", exact=False).inner_text()
        )
        p.get_by_text("Tarefa local").click()
        print("TABLES OK")
        p.evaluate("localStorage.setItem('vertex_access_token','x.eyJzdWIiOiJ2In0.x')")
        p.reload(wait_until="domcontentloaded")
        p.get_by_text("Esta conta ainda não tem dados", exact=False).first.wait_for()
        assert "Sangrador teste" not in p.locator("body").inner_text()
        assert not sent
        p.evaluate("localStorage.setItem('vertex_access_token','x.eyJzdWIiOiJ1In0.x')")
        p.goto(url + "/campo/agenda", wait_until="domcontentloaded")
        p.get_by_text("Trabalho 0").first.wait_for()
        print("ACCOUNT OK")
        c.route("**/api/**", api)
        c.set_offline(False)
        for _ in range(50):
            if sent:
                break
            p.wait_for_timeout(100)
        assert len(sent) == 1 and sent[0]["latitude"] == -20 and sent[0]["recordedAt"]
        print("SYNC OK")
        p.evaluate("localStorage.removeItem('vertex.field.checkin.v2:u')")
        p.goto(url + "/campo", wait_until="domcontentloaded")
        p.get_by_text("Fazer check-in", exact=True).click()
        c.route("**/api/field/checkin", lambda r: r.abort(), times=1)
        p.get_by_text("Confirmar check-in", exact=True).click()
        p.wait_for_function("!!localStorage.getItem('vertex.field.checkin.v2:u')")
        p.evaluate("window.dispatchEvent(new Event('online'))")
        for _ in range(50):
            if len(sent) > 1:
                break
            p.wait_for_timeout(100)
        assert len(sent) == 2
        print("UNSTABLE OK")
        c.route("**/api/field/tappers?*", lambda r: r.abort())
        p.reload(wait_until="domcontentloaded")
        p.get_by_text("Download incompleto", exact=False).first.wait_for()
        print("PARTIAL OK")
    except:
        print(p.url, p.locator("body").inner_text()[:550])
        print(p.evaluate("caches.keys()"))
        raise
    finally:
        b.close()
