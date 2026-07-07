// 과목 목록 템플릿
// id 는 반드시 숫자여야 하고, public 폴더의 CSV 파일명(ProblemXX.csv)의 XX와 맞아야 합니다.
// 예) id: 1  ->  public/Problem01.csv
//     id: 2  ->  public/Problem02.csv
// 과목이 더 필요하면 아래 형식대로 줄을 추가하세요.

const subjects = [
  { id: 1, name: "1과목 이름을 입력하세요" },
  { id: 2, name: "2과목 이름을 입력하세요" },
  { id: 3, name: "3과목 이름을 입력하세요" },
];

export default subjects;
