"""The one input-error type modules raise; the worker maps `analysis_code` onto the protocol code."""


class AnalysisInputError(Exception):
    """The input cannot be used at all; the host turns `analysis_code` into the stable protocol code."""

    analysis_code = "analysis_input_invalid"

    def __init__(self, message: str = "", *, code: str | None = None):
        super().__init__(message)
        if code is not None:
            self.analysis_code = code
