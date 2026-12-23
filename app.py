"""Streamlit host for ABC analysis. Excel never leaves the browser."""
from pathlib import Path
import json
import re

import streamlit as st
import streamlit.components.v1 as components

st.set_page_config(page_title="ABC-анализ ассортимента", page_icon="📊", layout="wide", initial_sidebar_state="collapsed")
st.markdown("""<style>
        footer, [data-testid='stFooter'], [data-testid='stAppFooter'], [data-testid='stStatusWidget'], [data-testid='stAppCreatorAvatar'], [data-testid='stAppCreatorName'] {display:none !important;}

    :root {color-scheme: light !important;}\n    html, body, .stApp, [data-testid='stAppViewContainer'], [data-testid='stMain'], .block-container {background: #f4f7f9 !important; color: #142a3a !important;}\n    [data-testid='stAppViewBlockContainer'] {background: #f4f7f9 !important;}\n    [data-testid='stCustomComponentV1'] iframe, iframe[title='streamlit.components.v1.html'] {background: #f4f7f9 !important; color-scheme: light !important; border: 0 !important;}\n    .block-container {max-width: 1500px; padding: 1.1rem 1.3rem 0.6rem;}
    [data-testid='stHeader'] {height: 0; background: transparent;}
    [data-testid='stDecoration'] {display: none;}
</style>""", unsafe_allow_html=True)

base = Path(__file__).resolve().parent
engine = re.sub(r"(?m)^export\s+", "", (base / "engine.mjs").read_text(encoding="utf-8"))
worker = engine + "\n" + (base / "worker.js").read_text(encoding="utf-8")
worker_literal = json.dumps(worker, ensure_ascii=False).replace("</", "<\\/")
html = (base / "interface.html").read_text(encoding="utf-8").replace("__WORKER_SOURCE__", worker_literal)
html = html.replace("__UTILITY_TEMPLATE_B64__", (base / "utility-template.b64").read_text(encoding="ascii").strip())
components.html(html, height=1260, scrolling=True)
