FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY sanitize.py open_ats_feeds.py worker.py ./

RUN useradd --create-home --shell /usr/sbin/nologin worker \
    && chown -R worker:worker /app

USER worker

CMD ["python", "worker.py"]
