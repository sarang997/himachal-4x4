/** The real roads that the game keeps, as places they pass through. Everything between these places comes from the map data. */
export type RoadClass = 'expressway' | 'fourlane' | 'highway' | 'hill' | 'rough' | 'track';

export interface RouteSpec {
  readonly id: string;
  readonly name: string;
  /** Real places in order, as [name, latitude, longitude]. */
  readonly via: readonly (readonly [string, number, number])[];
  /** Kind of road from each named place onward, starting with the first. */
  readonly classes: Readonly<Record<string, RoadClass>>;
}

export const ROUTES: readonly RouteSpec[] = [
  {
    id: 'trunk', name: 'Delhi to Manali',
    via: [
      ['Delhi', 28.6275, 77.2415], ['Kashmere Gate', 28.6686, 77.2300], ['Mukarba Chowk', 28.7370, 77.1560], ['Murthal', 29.0270, 77.0700], ['Panipat', 29.3909, 76.9770], ['Karnal', 29.6857, 76.9905 - 0.02],
      ['Pipli', 29.9790, 76.8900], ['Ambala', 30.3500, 76.8000 - 0.01], ['Zirakpur', 30.6420, 76.8170], ['Chandigarh', 30.7050, 76.8000], ['Kharar', 30.7460, 76.6480], ['Rupnagar', 30.9660, 76.5250],
      ['Kiratpur Sahib', 31.1800, 76.5650], ['Bilaspur bypass', 31.3300, 76.7300], ['Sundernagar', 31.5300, 76.9050], ['Mandi', 31.7080, 76.9320], ['Pandoh', 31.6690, 77.0560], ['Aut', 31.7350, 77.2050],
      ['Bhuntar', 31.8850, 77.1470], ['Kullu', 31.9580, 77.1090], ['Patlikuhal', 32.1170, 77.1450], ['Manali', 32.2430, 77.1890],
    ],
    classes: { Delhi: 'expressway', Ambala: 'fourlane', Sundernagar: 'highway' },
  },
  {
    id: 'rohtang', name: 'Manali to Kaza over the Rohtang Pass',
    via: [
      ['Manali', 32.2430, 77.1890], ['Palchan', 32.3080, 77.1780], ['Marhi', 32.3490, 77.2170], ['Rohtang La', 32.3710, 77.2470], ['Gramphu', 32.3920, 77.2630], ['Chhatru', 32.3170, 77.4170], ['Batal', 32.3590, 77.6170],
      ['Kunzum La', 32.3960, 77.6370], ['Losar', 32.4350, 77.7490], ['Kaza', 32.2270, 78.0710],
    ],
    classes: { Manali: 'hill', Gramphu: 'rough', Losar: 'hill' },
  },
  {
    id: 'atal', name: 'Atal Tunnel and Keylong',
    via: [['Palchan', 32.3080, 77.1780], ['Dhundi', 32.3640, 77.1290], ['Sissu', 32.4780, 77.1260], ['Tandi', 32.5490, 76.9750], ['Keylong', 32.5710, 77.0320], ['Jispa', 32.6370, 77.1780], ['Darcha', 32.6750, 77.2020], ['Baralacha La', 32.7600, 77.4200]],
    classes: { Palchan: 'highway', Keylong: 'hill' },
  },
  { id: 'koksar', name: 'Gramphu to Sissu', via: [['Gramphu', 32.3920, 77.2630], ['Koksar', 32.4120, 77.2360], ['Sissu', 32.4780, 77.1260]], classes: { Gramphu: 'hill' } },
  {
    id: 'shimla', name: 'Chandigarh to Aut through Shimla',
    via: [
      ['Zirakpur', 30.6420, 76.8170], ['Panchkula', 30.7000, 76.8600], ['Kalka', 30.8380, 76.9380], ['Solan', 30.9080, 77.0980], ['Shimla', 31.1020, 77.1650], ['Kufri', 31.0980, 77.2660], ['Theog', 31.1200, 77.3520],
      ['Narkanda', 31.2580, 77.4600], ['Sainj', 31.3500, 77.4900 - 0.03], ['Ani', 31.4560, 77.4180], ['Jalori Pass', 31.5340, 77.3720], ['Banjar', 31.6390, 77.3440], ['Aut', 31.7350, 77.2050],
    ],
    classes: { Zirakpur: 'fourlane', Kalka: 'highway', Sainj: 'hill' },
  },
  {
    id: 'kinnaur', name: 'Narkanda to Kaza through Kinnaur',
    via: [
      ['Sainj', 31.3500, 77.4600], ['Rampur', 31.4490, 77.6300], ['Jeori', 31.5290, 77.7740], ['Wangtu', 31.5600, 78.0050], ['Karcham', 31.5050, 78.1840], ['Reckong Peo road', 31.5260, 78.2720], ['Spillow', 31.6530, 78.4350],
      ['Khab', 31.8000, 78.6410], ['Nako', 31.8800, 78.6300], ['Sumdo', 32.0600, 78.5950], ['Tabo', 32.0930, 78.3830], ['Kaza', 32.2270, 78.0710],
    ],
    classes: { Sainj: 'highway', Jeori: 'hill' },
  },
  { id: 'parvati', name: 'Kasol and Manikaran', via: [['Bhuntar', 31.8850, 77.1470], ['Jari', 31.9950, 77.2390], ['Kasol', 32.0100, 77.3150], ['Manikaran', 32.0270, 77.3480], ['Barshaini', 32.0280, 77.4600]], classes: { Bhuntar: 'hill' } },
  {
    id: 'kangra', name: 'Mandi to McLeod Ganj',
    via: [['Mandi', 31.7080, 76.9320], ['Padhar', 31.8800, 76.9430], ['Joginder Nagar', 31.9880, 76.7900], ['Baijnath', 32.0520, 76.6490], ['Palampur', 32.1100, 76.5360], ['Dharamshala', 32.2150, 76.3230], ['McLeod Ganj', 32.2380, 76.3230]],
    classes: { Mandi: 'highway', Dharamshala: 'hill' },
  },
  { id: 'sangla', name: 'Sangla and Chitkul', via: [['Karcham', 31.5050, 78.1840], ['Sangla', 31.4240, 78.2650], ['Chitkul', 31.3510, 78.4370]], classes: { Karcham: 'hill' } },
  { id: 'kalpa', name: 'Reckong Peo and Kalpa', via: [['Reckong Peo road', 31.5260, 78.2720], ['Reckong Peo', 31.5380, 78.2700], ['Kalpa', 31.5370, 78.2550]], classes: { 'Reckong Peo road': 'hill' } },
  { id: 'kibber', name: 'Key and Kibber', via: [['Rangrik', 32.2500, 78.0350], ['Key', 32.2980, 78.0120], ['Kibber', 32.3310, 78.0090]], classes: { Rangrik: 'hill' } },
  { id: 'naggar', name: 'Naggar road', via: [['Kullu', 31.9650, 77.1130], ['Kais', 32.0300, 77.1420], ['Naggar', 32.1130, 77.1650], ['Jagatsukh', 32.1990, 77.2030], ['Manali', 32.2430, 77.1920]], classes: { Kullu: 'hill' } },
];
