import os
import secrets

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from analysis import analyze, calibrate
from historical import historical_baseline

app = FastAPI(title="MachineIOT analysis")


def authenticated(x_analysis_key: str = Header(default="")):
    expected = os.environ.get("AI_KEY", "")
    if not expected or not secrets.compare_digest(x_analysis_key.encode(), expected.encode()):
        raise HTTPException(401, "Invalid service credential")


class Batch(BaseModel):
    readings: list[dict] = Field(max_length=2000)
    baseline: dict | None = None
    thresholds: dict[str, float] = Field(default_factory=dict)


@app.get("/health")
def health():
    return {"status": "up"}


@app.post("/baseline", dependencies=[Depends(authenticated)])
def baseline(batch: Batch):
    try:
        return calibrate(batch.readings)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post("/analyze", dependencies=[Depends(authenticated)])
def analysis(batch: Batch):
    return analyze(batch.readings, batch.baseline, batch.thresholds)


class HistoricalBatch(Batch):
    allowDemo: bool = False


@app.post("/baseline/historical", dependencies=[Depends(authenticated)])
def historical(batch: HistoricalBatch):
    try:
        return historical_baseline(batch.readings, batch.allowDemo)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
