FROM node:22-bookworm-slim AS web
WORKDIR /build
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app/backend
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ ./
COPY --from=web /build/dist /app/frontend/dist
USER nobody
CMD ["sh", "-c", "python migrate.py && exec uvicorn main:app --host 0.0.0.0 --port \"${PORT:-8000}\" --workers 1 --no-access-log"]
