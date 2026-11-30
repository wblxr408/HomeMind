import pytest

from tools.device_control import DeviceController


class Gateway:
    def __init__(self, accepted=False, observed=None):
        self.accepted, self.observed = accepted, observed
    def set_device_state(self, device, state):
        return self.accepted
    def get_device_status(self, device):
        return self.observed


@pytest.mark.parametrize('gateway', [Gateway(False), Gateway(True, {'status': '关', 'brightness': 100})])
def test_legacy_controller_does_not_report_success_without_confirmed_state(gateway):
    controller = DeviceController(gateway)
    with pytest.raises(RuntimeError):
        controller.execute('灯光', 'on', {'brightness': 60})
    assert controller.state['灯光'] == {'status': '关', 'brightness': 100}


def test_legacy_gateway_uses_readback_after_success():
    controller = DeviceController(Gateway(True, {'status': '开', 'brightness': 60}))
    controller.execute('灯光', 'on', {'brightness': 60})
    assert controller.state['灯光'] == {'status': '开', 'brightness': 60}
