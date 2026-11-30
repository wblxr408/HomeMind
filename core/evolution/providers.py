"""Optional evolution providers; heavy third-party modules are imported only on use."""
from .code_lab import CodeLab, DockerRunner, ExpressionRunner
from .gepa_lab import PromptLab
from .lightning import Lightning

__all__ = ["CodeLab", "DockerRunner", "ExpressionRunner", "Lightning", "PromptLab"]
