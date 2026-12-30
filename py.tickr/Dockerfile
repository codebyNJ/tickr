FROM python:3.13-slim
WORKDIR /app
RUN pip install --no-cache-dir uv
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev
COPY app ./app
USER nobody
EXPOSE 4100
CMD [".venv/bin/python", "-m", "app.main"]
