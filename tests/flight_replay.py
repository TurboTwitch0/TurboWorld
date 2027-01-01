"""Local ADS-B replay shared by route screenshot checks. No production imports."""
import json
from datetime import datetime
from pathlib import Path

capture = json.loads((Path(__file__).parent / "fixtures" / "flight-replay.json").read_text())
when = datetime.fromisoformat(capture["flights"]["updatedAt"].replace("Z", "+00:00"))

# Delay one response even though its consumer cancelled. A component that
# unconditionally applies the most recent completion will show the wrong route.
_script = """(data => {
  const fetch = window.fetch;
  window.references = [];
  window.regions = [];
  window.fetch = async function(input, options) {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    const kind = url.searchParams.get('kind');
    if (url.pathname !== '/api/feed' || !['flights','flightRoute'].includes(kind))
      return fetch.apply(this, arguments);
    if (kind === 'flights') {
      regions.push(['lat','lon'].map(key => Number(url.searchParams.get(key))));
      if (window.flightOutage) return Response.json({
        status:'unavailable', items:[], source:data.flights.source,
        error:'Isolated aircraft feed outage', updatedAt:new Date().toISOString(),
        center:data.flights.center
      }, {status:503});
      if (window.onlyGround) return Response.json({...data.flights, items:data.stationary});
      return Response.json(data.flights);
    }
    const q = url.searchParams.get('q');
    references.push(q);
    if ((window.delayReference && references.length === 1) || window.holdReference) {
      options.signal.addEventListener('abort', () => {window.cancelled = true;});
      await new Promise(resolve => {window.releaseReference = resolve;});
    }
    if (window.failReference === "limited") return Response.json({items: [], status: 'unavailable'},
      {status:429, headers:{"Retry-After":"90"}});
    if (window.failReference) return Response.json({items: [], status: 'unavailable'}, {status: 503});
    if (window.noReference) return Response.json({...data.routes[q],route:null});
    return Response.json(data.routes[q]);
  };
})(%s)"""


def flight_script(data):
    return _script % json.dumps(data)


replay = flight_script(capture)
