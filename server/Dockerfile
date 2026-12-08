# UNTESTED in this repository: this file was written but the image has not been built or run yet.
# Build and start:   docker compose up -d   (needs Docker and the NVIDIA Container Toolkit)
# The base image already carries PyTorch with CUDA, so the server does not download it.
FROM pytorch/pytorch:2.5.1-cuda12.4-cudnn9-runtime

WORKDIR /app
COPY requirements.txt .
# torch comes from the base image; install the rest
RUN grep -v -i '^torch' requirements.txt > /tmp/req.txt && pip install --no-cache-dir -r /tmp/req.txt
COPY core.py guard.py server.py sources.py ./

ENV HF_HOME=/models PYTHONUNBUFFERED=1 CELLGEMMA_PORT=8811
EXPOSE 8811
# The model is downloaded into /models on the first start. Mount a volume there so it is kept.
CMD ["sh", "-c", "python -m uvicorn server:app --host ${CELLGEMMA_BIND:-0.0.0.0} --port ${CELLGEMMA_PORT} --workers 1"]
