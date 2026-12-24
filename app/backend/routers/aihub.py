from fastapi import APIRouter

# 仅允许网关通过服务端 SDK 调用模型。
router = APIRouter()
