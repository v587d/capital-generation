"""Shared primitives for the reviewed analysis modules.

Pure standard library only: the analysis runtime ships a minimal interpreter, and every module must
stay auditable line by line. Modules import from here instead of keeping their own copies — a
metric or a time parser with two implementations eventually reports two answers.
"""
from .version import LIB_VERSION

__all__ = ["LIB_VERSION"]
