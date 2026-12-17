FROM python:3.12-alpine
# tzdata für Europe/Zurich; sonst nur Python-Standardbibliothek
RUN apk add --no-cache tzdata
ENV TZ=Europe/Zurich PYTHONUNBUFFERED=1
WORKDIR /app
COPY common.py collector.py ./
COPY jobs ./jobs
USER nobody
CMD ["python", "collector.py"]
